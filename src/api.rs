//! JSON HTTP API.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{self, client_ip, Admin, User};
use crate::db::{now, MP_PER_INR};
use crate::instances::{self, CreateReq};
use crate::{host, payments, AppState};

pub struct ApiError(StatusCode, String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}
impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        ApiError(StatusCode::BAD_REQUEST, format!("{e:#}"))
    }
}
fn err(code: StatusCode, msg: &str) -> ApiError {
    ApiError(code, msg.to_string())
}
type R = Result<Json<Value>, ApiError>;

// ---------- auth ----------

pub(crate) fn start_session(state: &AppState, user_id: i64) -> anyhow::Result<String> {
    let token = auth::random_token(32);
    state.db.with(|c| {
        c.execute(
            "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)",
            params![auth::sha256_hex(&token), user_id, now() + auth::SESSION_TTL],
        )
    })?;
    Ok(auth::session_cookie(&token, state.cfg.cookie_secure, auth::SESSION_TTL))
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap, _u: User) -> Result<Response, ApiError> {
    if let Some(t) = auth::cookie(&headers, auth::SESSION_COOKIE) {
        let _ = state.db.with(|c| c.execute("DELETE FROM sessions WHERE token_hash=?", [auth::sha256_hex(&t)]));
    }
    Ok(([(header::SET_COOKIE, auth::session_cookie("", state.cfg.cookie_secure, 0))], Json(json!({"ok": true}))).into_response())
}

pub async fn me(State(state): State<AppState>, u: User) -> R {
    let bal = state.db.balance(u.id)?;
    Ok(Json(json!({
        "id": u.id, "email": u.email, "is_admin": u.is_admin,
        "balance_mp": bal, "unlimited": state.unlimited_user == Some(u.id),
        "payments": {
            "razorpay": state.cfg.razorpay_key_id.is_some() && state.cfg.razorpay_key_secret.is_some(),
            "stripe": state.cfg.stripe_secret_key.is_some(),
        },
        "ssh": {"host": state.cfg.ssh_host, "port": state.cfg.ssh_port},
    })))
}

// ---------- catalog / instances ----------

pub async fn catalog(State(state): State<AppState>, _u: User) -> R {
    let mut v = instances::catalog_json(&state);
    let cap = instances::capacity(&state)?;
    v["capacity"] = serde_json::to_value(cap).unwrap();
    Ok(Json(v))
}

pub async fn quote(State(state): State<AppState>, Json(q): Json<Value>) -> R {
    let cpu = q["cpu_milli"].as_i64().unwrap_or(250);
    let mem = q["mem_mb"].as_i64().unwrap_or(256);
    let disk = q["disk_gb"].as_i64().unwrap_or(2);
    let (run, stop) = state.cfg.prices_mp(cpu, mem, disk);
    Ok(Json(json!({"run_mp_hour": run, "stop_mp_hour": stop})))
}

fn instance_json(state: &AppState, i: &instances::Instance) -> Value {
    let mut v = serde_json::to_value(i).unwrap();
    v["ssh_host"] = json!(state.cfg.ssh_host);
    v["ssh_port"] = json!(state.cfg.ssh_port);
    if let Some(u) = &i.ssh_user {
        let port = if state.cfg.ssh_port == 22 { String::new() } else { format!(" -p {}", state.cfg.ssh_port) };
        v["ssh_command"] = json!(format!("ssh {}@{}{}", u, state.cfg.ssh_host, port));
    }
    v
}

pub async fn list_instances(State(state): State<AppState>, u: User) -> R {
    let list: Vec<instances::Instance> = state.db.with(|c| {
        let mut st = c.prepare(&format!(
            "SELECT {} FROM instances WHERE user_id=? AND status!='terminated' ORDER BY id DESC",
            instances::COLS
        ))?;
        let v = st.query_map([u.id], instances::row)?.filter_map(|r| r.ok()).collect();
        Ok(v)
    })?;
    Ok(Json(json!(list.iter().map(|i| instance_json(&state, i)).collect::<Vec<_>>())))
}

#[derive(Deserialize)]
pub struct NewInstance {
    name: String,
    image: String,
    cpu_milli: i64,
    mem_mb: i64,
    disk_gb: i64,
}

pub async fn create_instance(State(state): State<AppState>, headers: HeaderMap, u: User, Json(n): Json<NewInstance>) -> R {
    let (inst, pw) = instances::create(
        &state,
        u.id,
        CreateReq { name: n.name, image_key: n.image, cpu_milli: n.cpu_milli, mem_mb: n.mem_mb, disk_gb: n.disk_gb },
    )
    .await?;
    state.db.audit(Some(u.id), "instance.create", &format!("{} {}", inst.id, inst.image_key), &client_ip(&headers));
    let mut v = instance_json(&state, &inst);
    v["initial_password"] = json!(pw);
    Ok(Json(v))
}

pub async fn instance_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    u: User,
    Path((id, action)): Path<(i64, String)>,
) -> R {
    let inst = instances::get_owned(&state, id, u.id).map_err(|e| err(StatusCode::NOT_FOUND, &e.to_string()))?;
    let ip = client_ip(&headers);
    match action.as_str() {
        "start" => instances::start(&state, &inst).await?,
        "stop" => instances::stop(&state, &inst, None).await?,
        "restart" => {
            if inst.status != "running" {
                return Err(err(StatusCode::CONFLICT, "instance is not running"));
            }
            if let Some(c) = &inst.container_id {
                state.rt.docker.restart_container(c, None).await.map_err(anyhow::Error::from)?;
            }
        }
        "reset-password" => {
            let pw = auth::random_password();
            let h = auth::hash_password_async(pw.clone()).await?;
            state.db.with(|c| c.execute("UPDATE instances SET ssh_pw_hash=? WHERE id=?", params![h, id]))?;
            state.db.audit(Some(u.id), "instance.reset_password", &id.to_string(), &ip);
            return Ok(Json(json!({"password": pw})));
        }
        _ => return Err(err(StatusCode::NOT_FOUND, "unknown action")),
    }
    state.db.audit(Some(u.id), &format!("instance.{action}"), &id.to_string(), &ip);
    Ok(Json(instance_json(&state, &instances::get(&state, id)?.unwrap())))
}

pub async fn delete_instance(State(state): State<AppState>, headers: HeaderMap, u: User, Path(id): Path<i64>) -> R {
    let inst = instances::get_owned(&state, id, u.id).map_err(|e| err(StatusCode::NOT_FOUND, &e.to_string()))?;
    instances::terminate(&state, &inst).await?;
    state.db.audit(Some(u.id), "instance.terminate", &id.to_string(), &client_ip(&headers));
    Ok(Json(json!({"ok": true})))
}

// ---------- SSH keys ----------

pub async fn list_keys(State(state): State<AppState>, u: User) -> R {
    let v: Vec<Value> = state.db.with(|c| {
        let mut st = c.prepare("SELECT id,name,fingerprint,created_at FROM ssh_keys WHERE user_id=? ORDER BY id")?;
        let v = st
            .query_map([u.id], |r| Ok(json!({"id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)?, "fingerprint": r.get::<_, String>(2)?, "created_at": r.get::<_, i64>(3)?})))?
            .filter_map(|r| r.ok())
            .collect();
        Ok(v)
    })?;
    Ok(Json(json!(v)))
}

#[derive(Deserialize)]
pub struct NewKey {
    name: String,
    public_key: String,
}

pub async fn add_key(State(state): State<AppState>, u: User, Json(k): Json<NewKey>) -> R {
    let key = russh::keys::PublicKey::from_openssh(k.public_key.trim())
        .map_err(|_| err(StatusCode::BAD_REQUEST, "not a valid OpenSSH public key (ssh-ed25519 / ssh-rsa / ecdsa)"))?;
    let fp = key.fingerprint(russh::keys::HashAlg::Sha256).to_string();
    let canon = key.to_openssh().map_err(|e| anyhow::anyhow!("{e}"))?;
    let name: String = k.name.trim().chars().take(60).collect();
    let n: i64 = state.db.with(|c| c.query_row("SELECT COUNT(*) FROM ssh_keys WHERE user_id=?", [u.id], |r| r.get(0)))?;
    if n >= 20 {
        return Err(err(StatusCode::BAD_REQUEST, "key limit reached"));
    }
    state.db.with(|c| {
        c.execute(
            "INSERT INTO ssh_keys(user_id,name,public_key,fingerprint,created_at) VALUES (?,?,?,?,?)",
            params![u.id, if name.is_empty() { "key".to_string() } else { name }, canon, fp, now()],
        )
    })?;
    Ok(Json(json!({"ok": true, "fingerprint": fp})))
}

pub async fn delete_key(State(state): State<AppState>, u: User, Path(id): Path<i64>) -> R {
    state.db.with(|c| c.execute("DELETE FROM ssh_keys WHERE id=? AND user_id=?", params![id, u.id]))?;
    Ok(Json(json!({"ok": true})))
}

// ---------- billing ----------

pub async fn ledger(State(state): State<AppState>, u: User) -> R {
    let v: Vec<Value> = state.db.with(|c| {
        let mut st = c.prepare(
            "SELECT id,amount_mp,kind,instance_id,note,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 200",
        )?;
        let v = st
            .query_map([u.id], |r| {
                Ok(json!({"id": r.get::<_, i64>(0)?, "amount_mp": r.get::<_, i64>(1)?, "kind": r.get::<_, String>(2)?,
                          "instance_id": r.get::<_, Option<i64>>(3)?, "note": r.get::<_, Option<String>>(4)?, "created_at": r.get::<_, i64>(5)?}))
            })?
            .filter_map(|r| r.ok())
            .collect();
        Ok(v)
    })?;
    Ok(Json(json!(v)))
}

#[derive(Deserialize)]
pub struct Amount {
    amount_inr: i64,
}

pub async fn razorpay_order(State(state): State<AppState>, u: User, Json(a): Json<Amount>) -> R {
    Ok(Json(payments::razorpay_order(&state, u.id, a.amount_inr).await?))
}

#[derive(Deserialize)]
pub struct RzpVerify {
    razorpay_order_id: String,
    razorpay_payment_id: String,
    razorpay_signature: String,
}

pub async fn razorpay_verify(State(state): State<AppState>, u: User, Json(v): Json<RzpVerify>) -> R {
    let credited = payments::razorpay_verify(&state, u.id, &v.razorpay_order_id, &v.razorpay_payment_id, &v.razorpay_signature)?;
    Ok(Json(json!({"ok": true, "credited": credited})))
}

pub async fn stripe_checkout(State(state): State<AppState>, u: User, Json(a): Json<Amount>) -> R {
    Ok(Json(json!({"url": payments::stripe_checkout(&state, u.id, a.amount_inr).await?})))
}

pub async fn webhook_razorpay(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> StatusCode {
    let sig = headers.get("x-razorpay-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    match payments::razorpay_webhook(&state, &body, sig) {
        Ok(_) => StatusCode::OK,
        Err(e) => {
            tracing::warn!("razorpay webhook rejected: {e}");
            StatusCode::BAD_REQUEST
        }
    }
}

pub async fn webhook_stripe(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> StatusCode {
    let sig = headers.get("stripe-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    match payments::stripe_webhook(&state, &body, sig) {
        Ok(_) => StatusCode::OK,
        Err(e) => {
            tracing::warn!("stripe webhook rejected: {e}");
            StatusCode::BAD_REQUEST
        }
    }
}

// ---------- admin ----------

pub async fn admin_stats(State(state): State<AppState>, _a: Admin) -> R {
    let (mem_total, mem_avail) = host::meminfo_mb();
    let (disk_total, disk_avail) = host::disk(&state.cfg.data_dir);
    let cap = instances::capacity(&state)?;
    let counts: Value = state.db.with(|c| {
        c.query_row(
            "SELECT (SELECT COUNT(*) FROM users),
                    (SELECT COUNT(*) FROM instances WHERE status='running'),
                    (SELECT COUNT(*) FROM instances WHERE status='stopped'),
                    (SELECT COUNT(*) FROM instances WHERE status='error'),
                    (SELECT COALESCE(SUM(amount_mp),0) FROM ledger WHERE kind='recharge'),
                    (SELECT COALESCE(-SUM(amount_mp),0) FROM ledger WHERE kind='usage'),
                    (SELECT COALESCE(SUM(balance_mp),0) FROM users)",
            [],
            |r| {
                Ok(json!({"users": r.get::<_, i64>(0)?, "running": r.get::<_, i64>(1)?, "stopped": r.get::<_, i64>(2)?,
                          "failed": r.get::<_, i64>(3)?, "revenue_mp": r.get::<_, i64>(4)?, "usage_mp": r.get::<_, i64>(5)?,
                          "balances_mp": r.get::<_, i64>(6)?}))
            },
        )
    })?;
    let db_size = std::fs::metadata(format!("{}/nexshell.db", state.cfg.data_dir)).map(|m| m.len()).unwrap_or(0);
    let mismatches = state.db.verify_balances()?.len();
    let docker_ok = state.rt.docker.ping().await.is_ok();
    Ok(Json(json!({
        "host": {"mem_total_mb": mem_total, "mem_available_mb": mem_avail, "cpus": host::ncpu(), "load": host::loadavg(),
                 "disk_total_mb": disk_total, "disk_avail_mb": disk_avail, "arch": std::env::consts::ARCH},
        "control_plane": {"rss_mb": host::self_rss_mb(), "db_bytes": db_size, "active_terminals": state.terms.active(),
                          "uptime_s": state.started.elapsed().as_secs(), "docker": docker_ok, "ledger_mismatches": mismatches},
        "capacity": cap,
        "counts": counts,
        "gpu": host::gpu_summary(),
    })))
}

pub async fn admin_users(State(state): State<AppState>, _a: Admin) -> R {
    let v: Vec<Value> = state.db.with(|c| {
        let mut st = c.prepare(
            "SELECT u.id,u.email,u.is_admin,u.disabled,u.balance_mp,u.created_at,
                    (SELECT COUNT(*) FROM instances i WHERE i.user_id=u.id AND i.status!='terminated')
             FROM users u ORDER BY u.id DESC LIMIT 500",
        )?;
        let v = st
            .query_map([], |r| {
                Ok(json!({"id": r.get::<_, i64>(0)?, "email": r.get::<_, String>(1)?, "is_admin": r.get::<_, i64>(2)? == 1,
                          "disabled": r.get::<_, i64>(3)? == 1, "balance_mp": r.get::<_, i64>(4)?, "created_at": r.get::<_, i64>(5)?,
                          "instances": r.get::<_, i64>(6)?}))
            })?
            .filter_map(|r| r.ok())
            .collect();
        Ok(v)
    })?;
    Ok(Json(json!(v)))
}

#[derive(Deserialize)]
pub struct Credit {
    amount_inr: f64,
    note: String,
}

pub async fn admin_credit(State(state): State<AppState>, headers: HeaderMap, Admin(a): Admin, Path(uid): Path<i64>, Json(c): Json<Credit>) -> R {
    if !c.amount_inr.is_finite() || c.amount_inr.abs() > 100_000.0 || c.amount_inr == 0.0 {
        return Err(err(StatusCode::BAD_REQUEST, "invalid amount"));
    }
    let mp = (c.amount_inr * MP_PER_INR as f64).round() as i64;
    let reference = format!("admin:{}:{}", a.id, auth::random_token(8));
    let kind = if mp > 0 { "credit" } else { "adjust" };
    state.db.post_ledger(uid, mp, kind, Some(&reference), None, &format!("by {}: {}", a.email, c.note.chars().take(120).collect::<String>()))?;
    state.db.audit(Some(a.id), "admin.credit", &format!("user {uid} {mp}mp"), &client_ip(&headers));
    Ok(Json(json!({"ok": true, "balance_mp": state.db.balance(uid)?})))
}

pub async fn admin_user_toggle(State(state): State<AppState>, Admin(a): Admin, Path(uid): Path<i64>) -> R {
    if uid == a.id {
        return Err(err(StatusCode::BAD_REQUEST, "you cannot disable yourself"));
    }
    state.db.with(|c| {
        c.execute("UPDATE users SET disabled = 1 - disabled WHERE id=?", [uid])?;
        c.execute("DELETE FROM sessions WHERE user_id=?", [uid])
    })?;
    Ok(Json(json!({"ok": true})))
}

pub async fn admin_instances(State(state): State<AppState>, _a: Admin) -> R {
    let v: Vec<Value> = state.db.with(|c| {
        let mut st = c.prepare(&format!(
            "SELECT {}, (SELECT email FROM users u WHERE u.id=instances.user_id) FROM instances WHERE status!='terminated' ORDER BY id DESC LIMIT 500",
            instances::COLS
        ))?;
        let v = st
            .query_map([], |r| {
                let mut v = serde_json::to_value(instances::row(r)?).unwrap();
                v["email"] = json!(r.get::<_, String>(15)?);
                Ok(v)
            })?
            .filter_map(|r| r.ok())
            .collect();
        Ok(v)
    })?;
    Ok(Json(json!(v)))
}

pub async fn admin_instance_action(State(state): State<AppState>, headers: HeaderMap, Admin(a): Admin, Path((id, action)): Path<(i64, String)>) -> R {
    let inst = instances::get(&state, id)?.ok_or_else(|| err(StatusCode::NOT_FOUND, "not found"))?;
    match action.as_str() {
        "stop" => instances::stop(&state, &inst, Some("stopped by an administrator")).await?,
        "terminate" => instances::terminate(&state, &inst).await?,
        _ => return Err(err(StatusCode::NOT_FOUND, "unknown action")),
    }
    state.db.audit(Some(a.id), &format!("admin.instance.{action}"), &id.to_string(), &client_ip(&headers));
    Ok(Json(json!({"ok": true})))
}

pub async fn admin_images(State(state): State<AppState>, _a: Admin) -> R {
    let mut out = vec![];
    for i in crate::config::IMAGES {
        out.push(json!({"key": i.key, "label": i.label, "reference": i.reference, "pulled": state.rt.image_present(i.reference).await,
                        "pulling": state.pulling.lock().await.contains(i.key)}));
    }
    Ok(Json(json!(out)))
}

pub async fn admin_pull(State(state): State<AppState>, _a: Admin, Path(key): Path<String>) -> R {
    let img = crate::config::image(&key).ok_or_else(|| err(StatusCode::NOT_FOUND, "unknown image"))?;
    {
        let mut p = state.pulling.lock().await;
        if !p.insert(img.key.to_string()) {
            return Ok(Json(json!({"ok": true, "already": true})));
        }
    }
    let st = state.clone();
    tokio::spawn(async move {
        if let Err(e) = st.rt.pull(img.reference).await {
            tracing::warn!("pull {} failed: {e:#}", img.reference);
        }
        st.pulling.lock().await.remove(img.key);
    });
    Ok(Json(json!({"ok": true})))
}

pub async fn admin_audit(State(state): State<AppState>, _a: Admin) -> R {
    let v: Vec<Value> = state.db.with(|c| {
        let mut st = c.prepare("SELECT a.id,a.user_id,(SELECT email FROM users WHERE id=a.user_id),a.action,a.detail,a.ip,a.created_at FROM audit a ORDER BY a.id DESC LIMIT 200")?;
        let v = st
            .query_map([], |r| {
                Ok(json!({"id": r.get::<_, i64>(0)?, "user_id": r.get::<_, Option<i64>>(1)?, "email": r.get::<_, Option<String>>(2)?,
                          "action": r.get::<_, String>(3)?, "detail": r.get::<_, Option<String>>(4)?, "ip": r.get::<_, Option<String>>(5)?,
                          "created_at": r.get::<_, i64>(6)?}))
            })?
            .filter_map(|r| r.ok())
            .collect();
        Ok(v)
    })?;
    Ok(Json(json!(v)))
}

pub async fn health(State(state): State<AppState>) -> R {
    let db = state.db.with(|c| c.query_row("SELECT 1", [], |r| r.get::<_, i64>(0))).is_ok();
    let docker = state.rt.docker.ping().await.is_ok();
    Ok(Json(json!({"ok": db && docker, "db": db, "docker": docker, "rss_mb": host::self_rss_mb()})))
}

