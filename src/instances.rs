//! Instance lifecycle, admission control and per-second metering.

use anyhow::{anyhow, bail, Result};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;

use crate::config::{self, IMAGES};
use crate::db::now;
use crate::host;
use crate::runtime::{Runtime, Spec};
use crate::AppState;

#[derive(Serialize, Clone, Debug)]
pub struct Instance {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub image_key: String,
    pub image_label: String,
    pub container_id: Option<String>,
    pub ssh_user: Option<String>,
    pub cpu_milli: i64,
    pub mem_mb: i64,
    pub disk_gb: i64,
    pub status: String,
    pub status_note: Option<String>,
    pub run_mp_hour: i64,
    pub stop_mp_hour: i64,
    pub total_mp: i64,
    pub created_at: i64,
}

pub const COLS: &str = "id,user_id,name,image_key,container_id,ssh_user,cpu_milli,mem_mb,disk_gb,status,status_note,run_mp_hour,stop_mp_hour,total_mp,created_at";

pub fn row(r: &rusqlite::Row) -> rusqlite::Result<Instance> {
    let key: String = r.get(3)?;
    Ok(Instance {
        id: r.get(0)?,
        user_id: r.get(1)?,
        name: r.get(2)?,
        image_label: config::image(&key).map(|i| i.label.to_string()).unwrap_or_else(|| key.clone()),
        image_key: key,
        container_id: r.get(4)?,
        ssh_user: r.get(5)?,
        cpu_milli: r.get(6)?,
        mem_mb: r.get(7)?,
        disk_gb: r.get(8)?,
        status: r.get(9)?,
        status_note: r.get(10)?,
        run_mp_hour: r.get(11)?,
        stop_mp_hour: r.get(12)?,
        total_mp: r.get(13)?,
        created_at: r.get(14)?,
    })
}

pub fn get(state: &AppState, id: i64) -> Result<Option<Instance>> {
    state.db.with(|c| {
        c.query_row(&format!("SELECT {COLS} FROM instances WHERE id=?"), [id], row).optional()
    })
}

pub fn get_owned(state: &AppState, id: i64, user_id: i64) -> Result<Instance> {
    match get(state, id)? {
        Some(i) if i.user_id == user_id && i.status != "terminated" => Ok(i),
        _ => bail!("instance not found"),
    }
}

/// RAM/CPU currently committed to non-terminated, powered-on instances.
pub fn committed(state: &AppState) -> Result<(i64, i64)> {
    state.db.with(|c| {
        c.query_row(
            "SELECT COALESCE(SUM(mem_mb),0), COALESCE(SUM(cpu_milli),0) FROM instances
             WHERE status IN ('provisioning','running')",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    })
}

#[derive(Serialize)]
pub struct Capacity {
    pub host_mem_mb: i64,
    pub reserve_mb: i64,
    pub committed_mem_mb: i64,
    pub free_mem_mb: i64,
    pub host_cpu_milli: i64,
    pub committed_cpu_milli: i64,
    pub free_cpu_milli: i64,
    pub mem_available_mb: i64,
}

pub fn capacity(state: &AppState) -> Result<Capacity> {
    let (total, avail) = host::meminfo_mb();
    let (cm, cc) = committed(state)?;
    let reserve = state.cfg.host_reserve_mb;
    let cpu_total = (host::ncpu() as f64 * 1000.0 * state.cfg.cpu_overcommit) as i64;
    Ok(Capacity {
        host_mem_mb: total,
        reserve_mb: reserve,
        committed_mem_mb: cm,
        free_mem_mb: (total - reserve - cm).max(0),
        host_cpu_milli: cpu_total,
        committed_cpu_milli: cc,
        free_cpu_milli: (cpu_total - cc).max(0),
        mem_available_mb: avail,
    })
}

/// Real admission control: dedicated RAM is never oversold and the host reserve is kept.
fn admit(state: &AppState, mem_mb: i64, cpu_milli: i64) -> Result<()> {
    let cap = capacity(state)?;
    if mem_mb > cap.free_mem_mb {
        bail!("not enough free RAM on this host ({} MB free, {} MB requested)", cap.free_mem_mb, mem_mb);
    }
    if cpu_milli > cap.free_cpu_milli {
        bail!("not enough free CPU on this host ({} mCPU free)", cap.free_cpu_milli);
    }
    // live check as well: the kernel must actually have the memory available
    if cap.mem_available_mb < mem_mb + 64 {
        bail!("host is under memory pressure; try a smaller size or later");
    }
    Ok(())
}

pub fn sanitize_name(n: &str) -> String {
    let s: String = n
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let s = s.trim_matches('-').to_string();
    let s: String = s.chars().take(40).collect();
    if s.is_empty() { "workspace".into() } else { s }
}

pub struct CreateReq {
    pub name: String,
    pub image_key: String,
    pub cpu_milli: i64,
    pub mem_mb: i64,
    pub disk_gb: i64,
}

/// Validates, reserves capacity, records the instance and provisions it in the background.
/// Returns (instance, initial SSH password). The password is never stored in plaintext.
pub async fn create(state: &AppState, user_id: i64, req: CreateReq) -> Result<(Instance, String)> {
    let img = config::image(&req.image_key).ok_or_else(|| anyhow!("unknown image"))?;
    if std::env::consts::ARCH == "aarch64" && !img.arm64 {
        bail!("{} is not available on ARM64 hosts", img.label);
    }
    if !config::CPU_CHOICES.contains(&req.cpu_milli)
        || !config::MEM_CHOICES.contains(&req.mem_mb)
        || !config::DISK_CHOICES.contains(&req.disk_gb)
    {
        bail!("invalid size");
    }
    if req.mem_mb < img.min_mem_mb {
        bail!("{} needs at least {} MB RAM", img.label, img.min_mem_mb);
    }
    let name = sanitize_name(&req.name);
    let (run_mp, stop_mp) = state.cfg.prices_mp(req.cpu_milli, req.mem_mb, req.disk_gb);
    let password = crate::auth::random_password();
    let pw_hash = crate::auth::hash_password_async(password.clone()).await?;

    let id = {
        let _g = state.admission.lock().await; // serialize admission decisions
        let count: i64 = state.db.with(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM instances WHERE user_id=? AND status NOT IN ('terminated')",
                [user_id],
                |r| r.get(0),
            )
        })?;
        if state.unlimited_user != Some(user_id) && count >= state.cfg.max_instances_per_user {
            bail!("instance limit reached ({})", state.cfg.max_instances_per_user);
        }
        // Reserve credit: the wallet must cover at least one hour of runtime.
        let bal = state.db.balance(user_id)?;
        if state.unlimited_user != Some(user_id) && bal < run_mp {
            bail!(
                "insufficient balance: at least ₹{:.2} (one hour) is required",
                run_mp as f64 / 100_000.0
            );
        }
        admit(state, req.mem_mb, req.cpu_milli)?;
        let t = now();
        state.db.with(|c| {
            c.execute(
                "INSERT INTO instances(user_id,name,image_key,image_ref,ssh_pw_hash,cpu_milli,mem_mb,disk_gb,status,
                 run_mp_hour,stop_mp_hour,last_billed_at,created_at) VALUES (?,?,?,?,?,?,?,?,'provisioning',?,?,?,?)",
                params![user_id, name, img.key, img.reference, pw_hash, req.cpu_milli, req.mem_mb, req.disk_gb,
                        run_mp, stop_mp, t, t],
            )?;
            let id = c.last_insert_rowid();
            c.execute("UPDATE instances SET ssh_user=? WHERE id=?", params![format!("user{}", 1000 + id), id])?;
            Ok(id)
        })?
    };

    let st = state.clone();
    let image = img.reference.to_string();
    let hostname = name.clone();
    let (cpu, mem, disk) = (req.cpu_milli, req.mem_mb, req.disk_gb);
    tokio::spawn(async move {
        let spec = Spec { instance_id: id, user_id, hostname: &hostname, image: &image, cpu_milli: cpu, mem_mb: mem, disk_gb: disk };
        let r = st.rt.create(&spec).await;
        let _ = st.db.with(|c| match &r {
            Ok(cid) => c.execute(
                "UPDATE instances SET container_id=?, status='running', status_note=NULL, last_billed_at=? WHERE id=? AND status='provisioning'",
                params![cid, now(), id],
            ),
            Err(e) => c.execute(
                "UPDATE instances SET status='error', status_note=? WHERE id=?",
                params![format!("{e:#}"), id],
            ),
        });
        if let Err(e) = r {
            tracing::warn!(instance = id, "provisioning failed: {e:#}");
            let _ = st.rt.remove(id, Some(&Runtime::container_name(id))).await;
        }
    });

    Ok((get(state, id)?.unwrap(), password))
}

/// Charge usage up to now for one instance (pro-rated per second, integer math).
pub fn settle(state: &AppState, id: i64) -> Result<()> {
    state.db.with(|c| {
        let tx = c.transaction()?;
        let row: Option<(i64, String, i64, i64, i64)> = tx
            .query_row(
                "SELECT user_id,status,run_mp_hour,stop_mp_hour,last_billed_at FROM instances WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let Some((uid, status, run, stop, last)) = row else { return Ok(()) };
        let rate = match status.as_str() {
            "running" => run,
            "stopped" | "suspended" => stop,
            _ => 0,
        };
        let t = now();
        let secs = t - last;
        if secs <= 0 {
            return Ok(());
        }
        let rate = if state.unlimited_user == Some(uid) { 0 } else { rate };
        let charge = rate * secs / 3600;
        if charge > 0 {
            tx.execute(
                "INSERT INTO ledger(user_id,amount_mp,kind,instance_id,note,created_at) VALUES (?,?,?,?,?,?)",
                params![uid, -charge, "usage", id, format!("{status} {secs}s"), t],
            )?;
            tx.execute("UPDATE users SET balance_mp = balance_mp - ? WHERE id=?", params![charge, uid])?;
            tx.execute("UPDATE instances SET total_mp = total_mp + ? WHERE id=?", params![charge, id])?;
        }
        // Advance only by the seconds actually billed so remainders are never lost.
        let billed_secs = if rate > 0 { charge * 3600 / rate } else { secs };
        let billed_secs = if charge == 0 && rate > 0 { 0 } else { billed_secs };
        tx.execute("UPDATE instances SET last_billed_at = last_billed_at + ? WHERE id=?", params![billed_secs, id])?;
        tx.commit()
    })
}

pub async fn stop(state: &AppState, inst: &Instance, note: Option<&str>) -> Result<()> {
    settle(state, inst.id)?;
    if let Some(cid) = &inst.container_id {
        state.rt.stop(cid).await?;
    }
    state.db.with(|c| {
        c.execute(
            "UPDATE instances SET status='stopped', status_note=? WHERE id=? AND status='running'",
            params![note, inst.id],
        )
    })?;
    Ok(())
}

pub async fn start(state: &AppState, inst: &Instance) -> Result<()> {
    if inst.status != "stopped" {
        bail!("instance is {}", inst.status);
    }
    let Some(cid) = inst.container_id.clone() else { bail!("instance has no container") };
    {
        let _g = state.admission.lock().await;
        if state.unlimited_user != Some(inst.user_id) && state.db.balance(inst.user_id)? < inst.run_mp_hour {
            bail!("insufficient balance: recharge your wallet to start this instance");
        }
        admit(state, inst.mem_mb, inst.cpu_milli)?;
        settle(state, inst.id)?;
        state.db.with(|c| {
            c.execute("UPDATE instances SET status='running', status_note=NULL WHERE id=?", [inst.id])
        })?;
    }
    if let Err(e) = state.rt.start(&cid).await {
        state.db.with(|c| {
            c.execute(
                "UPDATE instances SET status='stopped', status_note=? WHERE id=?",
                params![format!("start failed: {e}"), inst.id],
            )
        })?;
        return Err(e);
    }
    Ok(())
}

pub async fn terminate(state: &AppState, inst: &Instance) -> Result<()> {
    settle(state, inst.id)?;
    state.rt.remove(inst.id, inst.container_id.as_deref()).await?;
    state.db.with(|c| {
        c.execute(
            "UPDATE instances SET status='terminated', ssh_pw_hash=NULL WHERE id=?",
            [inst.id],
        )
    })?;
    Ok(())
}

/// Background loop: meter every minute, stop instances of wallets that ran dry,
/// and keep DB state consistent with the container runtime.
pub async fn metering_loop(state: AppState) {
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
    loop {
        tick.tick().await;
        let ids: Vec<i64> = state
            .db
            .with(|c| {
                let mut st = c.prepare("SELECT id FROM instances WHERE status IN ('running','stopped')")?;
                let v = st.query_map([], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
                Ok(v)
            })
            .unwrap_or_default();
        for id in ids {
            if let Err(e) = settle(&state, id) {
                tracing::error!(instance = id, "metering failed: {e:#}");
            }
        }
        // Wallets at or below zero: power off running instances (data is kept).
        let dry: Vec<Instance> = state
            .db
            .with(|c| {
                let mut st = c.prepare(&format!(
                    "SELECT {} FROM instances i JOIN users u ON u.id=i.user_id
                     WHERE i.status='running' AND u.balance_mp <= 0",
                    COLS.split(',').map(|c| format!("i.{c}")).collect::<Vec<_>>().join(",")
                ))?;
                let v = st.query_map([], row)?.filter_map(|r| r.ok()).collect();
                Ok(v)
            })
            .unwrap_or_default();
        for inst in dry {
            if state.unlimited_user == Some(inst.user_id) { continue; }
            tracing::info!(instance = inst.id, "stopping: wallet balance exhausted");
            let _ = stop(&state, &inst, Some("stopped automatically: wallet balance exhausted")).await;
            state.db.audit(Some(inst.user_id), "instance.autostop", &inst.id.to_string(), "system");
        }
        // Reconcile: a "running" instance whose container died (e.g. OOM) is marked stopped.
        let running: Vec<Instance> = state
            .db
            .with(|c| {
                let mut st = c.prepare(&format!("SELECT {COLS} FROM instances WHERE status='running'"))?;
                let v = st.query_map([], row)?.filter_map(|r| r.ok()).collect();
                Ok(v)
            })
            .unwrap_or_default();
        for inst in running {
            if let Some(cid) = &inst.container_id {
                if !state.rt.is_running(cid).await {
                    let _ = state.rt.start(cid).await;
                    if !state.rt.is_running(cid).await {
                        let _ = settle(&state, inst.id);
                        let _ = state.db.with(|c| {
                            c.execute(
                                "UPDATE instances SET status='stopped', status_note='container exited unexpectedly' WHERE id=?",
                                [inst.id],
                            )
                        });
                    }
                }
            }
        }
        // Expired sessions
        let _ = state.db.with(|c| c.execute("DELETE FROM sessions WHERE expires_at < ?", [now()]));
    }
}

/// On boot: anything left mid-provisioning by a crash is marked failed and cleaned up.
pub async fn recover(state: &AppState) {
    let stuck: Vec<i64> = state
        .db
        .with(|c| {
            let mut st = c.prepare("SELECT id FROM instances WHERE status='provisioning'")?;
            let v = st.query_map([], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
            Ok(v)
        })
        .unwrap_or_default();
    for id in stuck {
        let _ = state.rt.remove(id, Some(&Runtime::container_name(id))).await;
        let _ = state.db.with(|c| {
            c.execute(
                "UPDATE instances SET status='error', status_note='interrupted by a platform restart; please recreate' WHERE id=?",
                [id],
            )
        });
    }
}

pub fn catalog_json(state: &AppState) -> serde_json::Value {
    let arm = std::env::consts::ARCH == "aarch64";
    let images: Vec<_> = IMAGES
        .iter()
        .filter(|i| !arm || i.arm64)
        .map(|i| serde_json::json!({"key": i.key, "label": i.label, "family": i.family, "min_mem_mb": i.min_mem_mb}))
        .collect();
    let cfg = &state.cfg;
    serde_json::json!({
        "images": images,
        "cpu": config::CPU_CHOICES,
        "mem": config::MEM_CHOICES,
        "disk": config::DISK_CHOICES,
        "prices_paise_hour": {
            "vcpu": cfg.price_vcpu_hour, "gb_ram": cfg.price_gb_ram_hour,
            "gb_disk": cfg.price_gb_disk_hour, "platform": cfg.price_platform_hour
        },
        "gpu": host::gpu_summary(),
        "arch": std::env::consts::ARCH,
    })
}
