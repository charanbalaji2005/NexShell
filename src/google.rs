use crate::{auth, db::now, AppState};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap},
    response::{IntoResponse, Redirect, Response},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const COOKIE: &str = "__Host-nx_google";
fn callback_url(s: &AppState) -> String {
    format!(
        "{}/api/auth/google/callback",
        s.cfg.public_url.trim_end_matches('/')
    )
}

pub async fn begin(State(s): State<AppState>) -> Response {
    let Ok(client) = std::env::var("GOOGLE_CLIENT_ID") else {
        return Redirect::to("/app?error=google#login").into_response();
    };
    let verifier = auth::random_token(32);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = auth::random_token(32);
    let mut url = reqwest::Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
    url.query_pairs_mut().extend_pairs([
        ("client_id", client.as_str()),
        ("redirect_uri", &callback_url(&s)),
        ("response_type", "code"),
        ("scope", "openid email"),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("prompt", "select_account"),
    ]);
    let cookie =
        format!("{COOKIE}={state}.{verifier}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600");
    ([(header::SET_COOKIE, cookie)], Redirect::to(url.as_str())).into_response()
}

#[derive(Deserialize)]
pub struct Callback {
    code: Option<String>,
    state: Option<String>,
}
#[derive(Deserialize)]
struct Token {
    access_token: String,
}
#[derive(Deserialize)]
struct Identity {
    sub: String,
    email: String,
    email_verified: bool,
}

async fn exchange(s: &AppState, h: &HeaderMap, q: Callback) -> anyhow::Result<String> {
    let cookie = auth::cookie(h, COOKIE).ok_or_else(|| anyhow::anyhow!("expired"))?;
    let (state, verifier) = cookie
        .split_once('.')
        .ok_or_else(|| anyhow::anyhow!("invalid"))?;
    anyhow::ensure!(state.len() == 64 && q.state.as_deref() == Some(state));
    let code = q.code.ok_or_else(|| anyhow::anyhow!("cancelled"))?;
    let token: Token = s
        .http
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code),
            ("client_id", std::env::var("GOOGLE_CLIENT_ID")?),
            ("client_secret", std::env::var("GOOGLE_CLIENT_SECRET")?),
            ("redirect_uri", callback_url(s)),
            ("grant_type", "authorization_code".into()),
            ("code_verifier", verifier.into()),
        ])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let identity: Identity = s
        .http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(token.access_token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    anyhow::ensure!(identity.email_verified && !identity.sub.is_empty());
    let email = identity.email.to_lowercase();
    let owner = s.cfg.admin_email.as_deref() == Some(email.as_str());
    let (uid,created)=s.db.with(|c|{
        let tx=c.transaction()?;
        let existing:Option<i64>=tx.query_row("SELECT u.id FROM google_accounts g JOIN users u ON u.id=g.user_id WHERE g.subject=? AND u.disabled=0 AND u.email=?",params![identity.sub,email],|r|r.get(0)).optional()?;
        if let Some(id)=existing {return Ok((id,false))}
        // Only the pre-provisioned owner can link an existing account by verified Gmail address.
        let created=tx.execute("INSERT INTO users(email,pw_hash,is_admin,created_at) VALUES (?,'!',?,?) ON CONFLICT(email) DO NOTHING",params![email,owner,now()])?==1;
        if !created && !(owner && email.ends_with("@gmail.com")) {return Err(rusqlite::Error::InvalidQuery)}
        let id:i64=tx.query_row("SELECT id FROM users WHERE email=? AND disabled=0 AND is_admin=?",params![email,owner],|r|r.get(0))?;
        tx.execute("INSERT INTO google_accounts(subject,user_id) VALUES (?,?)",params![identity.sub,id])?;
        tx.commit()?;
        Ok((id,created))
    })?;
    if created && s.cfg.signup_credit_inr > 0 {
        s.db.post_ledger(
            uid,
            s.cfg.signup_credit_inr * crate::db::MP_PER_INR,
            "promo",
            Some(&format!("signup:{uid}")),
            None,
            "welcome credit",
        )?;
    }
    s.db.audit(Some(uid), "user.google_login", "", &auth::client_ip(h));
    crate::api::start_session(s, uid)
}

pub async fn callback(
    State(s): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<Callback>,
) -> Response {
    let mut res = match exchange(&s, &headers, q).await {
        Ok(cookie) => (
            [(header::SET_COOKIE, cookie)],
            Redirect::to("/app#instances"),
        )
            .into_response(),
        Err(_) => Redirect::to("/app?error=google#login").into_response(),
    };
    res.headers_mut().append(
        header::SET_COOKIE,
        "__Host-nx_google=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
            .parse()
            .unwrap(),
    );
    res
}
