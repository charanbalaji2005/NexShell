//! Passwords (Argon2id), sessions, CSRF and login rate limiting.

use anyhow::Result;
use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method, StatusCode};
use rand::RngCore;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

use crate::db::now;
use crate::AppState;

pub const SESSION_COOKIE: &str = "nx_session";
pub const SESSION_TTL: i64 = 7 * 24 * 3600;

fn argon() -> Argon2<'static> {
    // OWASP baseline for Argon2id: 19 MiB, 2 iterations, 1 lane. Fits a 1 GB host.
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(19 * 1024, 2, 1, None).unwrap())
}

pub fn hash_password(pw: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Ok(argon()
        .hash_password(pw.as_bytes(), &salt)
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .to_string())
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(h) => argon().verify_password(pw.as_bytes(), &h).is_ok(),
        Err(_) => false,
    }
}

pub async fn hash_password_async(pw: String) -> Result<String> {
    tokio::task::spawn_blocking(move || hash_password(&pw)).await?
}

pub async fn verify_password_async(pw: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&pw, &hash)).await.unwrap_or(false)
}

pub fn random_token(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::rngs::OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

#[test]
fn instance_passwords_are_independent() {
    let first = random_password();
    let second = random_password();
    let first_hash = hash_password(&first).unwrap();
    let second_hash = hash_password(&second).unwrap();
    assert!(verify_password(&first, &first_hash));
    assert!(verify_password(&second, &second_hash));
    assert!(!verify_password(&first, &second_hash));
    assert!(!verify_password(&second, &first_hash));
}

/// Human-friendly random password: 16 chars from an unambiguous alphabet (~92 bits).
pub fn random_password() -> String {
    const A: &[u8] = b"abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut out = String::new();
    let mut b = [0u8; 1];
    while out.len() < 16 {
        rand::rngs::OsRng.fill_bytes(&mut b);
        // rejection sampling to avoid modulo bias
        if (b[0] as usize) < 256 - (256 % A.len()) {
            out.push(A[b[0] as usize % A.len()] as char);
        }
    }
    out
}

pub fn sha256_hex(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

pub fn client_ip(headers: &HeaderMap) -> String {
    // The API only listens on localhost behind Caddy, which sets X-Forwarded-For to the real
    // client address and (by default) ignores spoofed incoming values.
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "local".into())
}

pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    for h in headers.get_all("cookie") {
        if let Ok(s) = h.to_str() {
            for part in s.split(';') {
                let mut kv = part.trim().splitn(2, '=');
                if kv.next() == Some(name) {
                    return kv.next().map(|v| v.to_string());
                }
            }
        }
    }
    None
}

pub fn session_cookie(token: &str, secure: bool, max_age: i64) -> String {
    format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    )
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub is_admin: bool,
}

pub fn user_from_headers(state: &AppState, headers: &HeaderMap) -> Option<User> {
    let token = cookie(headers, SESSION_COOKIE)?;
    if token.len() != 64 {
        return None;
    }
    let th = sha256_hex(&token);
    state
        .db
        .with(|c| {
            c.query_row(
                "SELECT u.id, u.email, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0",
                rusqlite::params![th, now()],
                |r| Ok(User { id: r.get(0)?, email: r.get(1)?, is_admin: r.get::<_, i64>(2)? == 1 }),
            )
            .optional()
        })
        .ok()
        .flatten()
}

/// Extractor: authenticated user. Mutating requests must also carry `X-NexShell: 1`, a custom
/// header browsers will not send cross-site without a CORS preflight (which we never grant).
impl FromRequestParts<AppState> for User {
    type Rejection = (StatusCode, axum::Json<serde_json::Value>);
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        if parts.method != Method::GET && parts.method != Method::HEAD {
            if parts.headers.get("x-nexshell").map(|v| v.as_bytes()) != Some(b"1") {
                return Err((StatusCode::FORBIDDEN, axum::Json(serde_json::json!({"error": "missing CSRF header"}))));
            }
        }
        user_from_headers(state, &parts.headers).ok_or((StatusCode::UNAUTHORIZED, axum::Json(serde_json::json!({"error": "not signed in"}))))
    }
}

pub struct Admin(pub User);
impl FromRequestParts<AppState> for Admin {
    type Rejection = (StatusCode, axum::Json<serde_json::Value>);
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let u = User::from_request_parts(parts, state).await?;
        if !u.is_admin {
            return Err((StatusCode::FORBIDDEN, axum::Json(serde_json::json!({"error": "admin only"}))));
        }
        Ok(Admin(u))
    }
}

/// Sliding-window failure limiter used for web logins and SSH logins.
pub struct RateLimiter {
    inner: Mutex<HashMap<String, (u32, Instant)>>,
    max: u32,
    window_secs: u64,
}

impl RateLimiter {
    pub fn new(max: u32, window_secs: u64) -> Self {
        RateLimiter { inner: Mutex::new(HashMap::new()), max, window_secs }
    }
    pub fn blocked(&self, key: &str) -> bool {
        let m = self.inner.lock().unwrap();
        match m.get(key) {
            Some((n, t)) => *n >= self.max && t.elapsed().as_secs() < self.window_secs,
            None => false,
        }
    }
    pub fn fail(&self, key: &str) {
        let mut m = self.inner.lock().unwrap();
        if m.len() > 50_000 {
            let w = self.window_secs;
            m.retain(|_, (_, t)| t.elapsed().as_secs() < w);
        }
        let e = m.entry(key.to_string()).or_insert((0, Instant::now()));
        if e.1.elapsed().as_secs() >= self.window_secs {
            *e = (0, Instant::now());
        }
        e.0 += 1;
    }
    pub fn clear(&self, key: &str) {
        self.inner.lock().unwrap().remove(key);
    }
}
