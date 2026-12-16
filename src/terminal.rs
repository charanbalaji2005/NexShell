//! Browser terminal: xterm.js <-> WebSocket <-> Docker exec (real PTY inside the customer container).

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use futures::{SinkExt, StreamExt};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

use crate::auth::user_from_headers;
use crate::instances;
use crate::runtime::LOGIN_SHELL;
use crate::AppState;

/// Global and per-user concurrent terminal limits (shared by web terminals and SSH sessions).
pub struct TermLimits {
    inner: Mutex<(usize, HashMap<i64, usize>)>,
    max_total: usize,
    max_user: usize,
}

pub struct TermGuard {
    limits: Arc<TermLimits>,
    user: i64,
}

impl Drop for TermGuard {
    fn drop(&mut self) {
        let mut g = self.limits.inner.lock().unwrap();
        g.0 = g.0.saturating_sub(1);
        if let Some(n) = g.1.get_mut(&self.user) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                g.1.remove(&self.user);
            }
        }
    }
}

impl TermLimits {
    pub fn new(max_total: usize, max_user: usize) -> Arc<Self> {
        Arc::new(TermLimits { inner: Mutex::new((0, HashMap::new())), max_total, max_user })
    }
    pub fn acquire(self: &Arc<Self>, user: i64, unlimited: bool) -> Result<TermGuard, &'static str> {
        let mut g = self.inner.lock().unwrap();
        if g.0 >= self.max_total {
            return Err("the platform terminal limit is reached; try again shortly");
        }
        let n = g.1.get(&user).copied().unwrap_or(0);
        if !unlimited && n >= self.max_user {
            return Err("you already have the maximum number of open terminals");
        }
        g.0 += 1;
        g.1.insert(user, n + 1);
        Ok(TermGuard { limits: self.clone(), user })
    }
    pub fn active(&self) -> usize {
        self.inner.lock().unwrap().0
    }
}

#[derive(Deserialize)]
pub struct Size {
    cols: Option<u16>,
    rows: Option<u16>,
}

#[derive(Deserialize)]
#[serde(tag = "t")]
enum ClientMsg {
    #[serde(rename = "i")]
    Input { d: String },
    #[serde(rename = "r")]
    Resize { c: u16, r: u16 },
    #[serde(rename = "p")]
    Ping,
}

pub async fn ws_terminal(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Query(size): Query<Size>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    // Cross-site WebSocket hijacking protection: Origin must match our public URL / Host.
    let origin = headers.get("origin").and_then(|v| v.to_str().ok()).unwrap_or("");
    let host = headers.get("host").and_then(|v| v.to_str().ok()).unwrap_or("");
    let origin_host = origin.trim_start_matches("https://").trim_start_matches("http://");
    if origin.is_empty() || (origin_host != host && origin != state.cfg.public_url) {
        return (StatusCode::FORBIDDEN, "bad origin").into_response();
    }
    let Some(user) = user_from_headers(&state, &headers) else {
        return (StatusCode::UNAUTHORIZED, "not signed in").into_response();
    };
    let inst = match instances::get_owned(&state, id, user.id) {
        Ok(i) => i,
        Err(_) => return (StatusCode::NOT_FOUND, "instance not found").into_response(),
    };
    if inst.status != "running" {
        return (StatusCode::CONFLICT, "instance is not running").into_response();
    }
    let guard = match state.terms.acquire(user.id, state.unlimited_user == Some(user.id)) {
        Ok(g) => g,
        Err(e) => return (StatusCode::TOO_MANY_REQUESTS, e).into_response(),
    };
    let cid = inst.container_id.clone().unwrap_or_default();
    let ip = crate::auth::client_ip(&headers);
    state.db.audit(Some(user.id), "terminal.open", &format!("instance {id}"), &ip);
    let cols = size.cols.unwrap_or(120);
    let rows = size.rows.unwrap_or(32);
    ws.max_message_size(64 * 1024)
        .on_upgrade(move |socket| async move {
            let _guard = guard;
            if let Err(e) = run(state, socket, cid, cols, rows).await {
                tracing::debug!("terminal closed: {e:#}");
            }
        })
}

async fn run(state: AppState, socket: WebSocket, cid: String, cols: u16, rows: u16) -> anyhow::Result<()> {
    let (mut tx, mut rx) = socket.split();
    let (exec_id, mut output, mut input) =
        match state.rt.exec(&cid, LOGIN_SHELL, true, Some((cols, rows)), vec![]).await {
            Ok(v) => v,
            Err(e) => {
                let _ = tx.send(Message::Text(format!("\r\n\x1b[31mCould not open shell: {e}\x1b[0m\r\n").into())).await;
                return Ok(());
            }
        };
    let idle = Duration::from_secs(state.cfg.terminal_idle_timeout.max(60));
    let mut last_input = Instant::now();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    loop {
        tokio::select! {
            out = output.next() => {
                match out {
                    Some(Ok(chunk)) => {
                        // awaiting the send gives natural backpressure: we stop reading the PTY
                        // while the browser is slow, so nothing piles up in server memory.
                        tx.send(Message::Binary(chunk.into_bytes())).await?;
                    }
                    _ => {
                        let _ = tx.send(Message::Text("\r\n\x1b[90m[session ended]\x1b[0m\r\n".into())).await;
                        break;
                    }
                }
            }
            msg = rx.next() => {
                match msg {
                    Some(Ok(Message::Text(t))) => {
                        match serde_json::from_str::<ClientMsg>(&t) {
                            Ok(ClientMsg::Input { d }) => { last_input = Instant::now(); input.write_all(d.as_bytes()).await?; }
                            Ok(ClientMsg::Resize { c, r }) => { let _ = state.rt.resize(&exec_id, c, r).await; }
                            Ok(ClientMsg::Ping) => {}
                            Err(_) => {}
                        }
                    }
                    Some(Ok(Message::Binary(b))) => { last_input = Instant::now(); input.write_all(&b).await?; }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
            _ = heartbeat.tick() => {
                if last_input.elapsed() > idle {
                    let _ = tx.send(Message::Text("\r\n\x1b[33m[disconnected after inactivity]\x1b[0m\r\n".into())).await;
                    break;
                }
                tx.send(Message::Ping(Vec::new().into())).await?;
            }
        }
    }
    // Ending the exec: closing stdin makes the login shell exit (Ctrl-D semantics).
    let _ = input.write_all(b"\x04").await;
    let _ = input.shutdown().await;
    let _ = tx.close().await;
    Ok(())
}
