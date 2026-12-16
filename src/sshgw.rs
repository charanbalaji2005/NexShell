//! Public SSH gateway (port 2222 by default). `ssh user1042@host -p 2222` authenticates against the
//! NexShell database and lands inside that customer's container — never on the host.

use async_trait::async_trait;
use futures::StreamExt;
use russh::keys::{PrivateKey, PublicKey};
use russh::server::{Auth, Handle, Msg, Server as _, Session};
use russh::{Channel, ChannelId, CryptoVec, MethodSet, Pty};
use rusqlite::OptionalExtension;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

use crate::auth::{verify_password_async, RateLimiter};
use crate::runtime::{InWriter, LOGIN_SHELL, SFTP_SERVER};
use crate::terminal::TermGuard;
use crate::AppState;

pub async fn run(state: AppState) -> anyhow::Result<()> {
    let key_path = format!("{}/ssh_host_ed25519_key", state.cfg.data_dir);
    let key = match std::fs::read_to_string(&key_path) {
        Ok(s) => PrivateKey::from_openssh(&s)?,
        Err(_) => {
            let k = PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519)?;
            let pem = k.to_openssh(russh::keys::ssh_key::LineEnding::LF)?;
            std::fs::write(&key_path, pem.as_bytes())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o600))?;
            }
            k
        }
    };
    tracing::info!(
        "SSH gateway host key: {}",
        key.public_key().fingerprint(russh::keys::HashAlg::Sha256)
    );
    let config = Arc::new(russh::server::Config {
        methods: MethodSet::PASSWORD | MethodSet::PUBLICKEY,
        auth_rejection_time: Duration::from_secs(2),
        auth_rejection_time_initial: Some(Duration::from_secs(0)),
        max_auth_attempts: 4,
        inactivity_timeout: Some(Duration::from_secs(state.cfg.terminal_idle_timeout.max(60))),
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 4,
        keys: vec![key],
        server_id: russh::SshId::Standard("SSH-2.0-NexShell".into()),
        ..Default::default()
    });
    let mut server = Gateway { state: state.clone(), limiter: Arc::new(RateLimiter::new(10, 600)) };
    let addr = state.cfg.ssh_listen.clone();
    tracing::info!("SSH gateway listening on {addr}");
    server.run_on_address(config, addr).await?;
    Ok(())
}

struct Gateway {
    state: AppState,
    limiter: Arc<RateLimiter>,
}

impl russh::server::Server for Gateway {
    type Handler = Conn;
    fn new_client(&mut self, peer: Option<SocketAddr>) -> Conn {
        Conn {
            state: self.state.clone(),
            limiter: self.limiter.clone(),
            ip: peer.map(|p| p.ip().to_string()).unwrap_or_default(),
            target: None,
            channels: HashMap::new(),
        }
    }
}

#[derive(Clone)]
struct Target {
    instance_id: i64,
    user_id: i64,
    container: String,
}

#[derive(Default)]
struct ChanState {
    pty: Option<(u16, u16)>,
    env: Vec<String>,
    exec_id: Option<String>,
    input: Option<Arc<Mutex<InWriter>>>,
    _guard: Option<TermGuard>,
}

struct Conn {
    state: AppState,
    limiter: Arc<RateLimiter>,
    ip: String,
    target: Option<Target>,
    channels: HashMap<ChannelId, ChanState>,
}

fn reject() -> Auth {
    Auth::Reject { proceed_with_methods: None }
}

impl Conn {
    fn lookup(&self, ssh_user: &str) -> Option<(i64, i64, Option<String>, Option<String>, String)> {
        self.state
            .db
            .with(|c| {
                c.query_row(
                    "SELECT i.id, i.user_id, i.container_id, i.ssh_pw_hash, i.status FROM instances i
                     JOIN users u ON u.id=i.user_id
                     WHERE i.ssh_user=? AND i.status!='terminated' AND u.disabled=0",
                    [ssh_user],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()
            })
            .ok()
            .flatten()
    }

    fn user_keys(&self, user_id: i64) -> Vec<PublicKey> {
        self.state
            .db
            .with(|c| {
                let mut st = c.prepare("SELECT public_key FROM ssh_keys WHERE user_id=?")?;
                let v: Vec<String> = st.query_map([user_id], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
                Ok(v)
            })
            .unwrap_or_default()
            .iter()
            .filter_map(|k| PublicKey::from_openssh(k).ok())
            .collect()
    }

    fn key_allowed(&self, user: &str, key: &PublicKey) -> Option<(i64, i64, Option<String>)> {
        let (iid, uid, cid, _, _) = self.lookup(user)?;
        let ok = self.user_keys(uid).iter().any(|k| k.key_data() == key.key_data());
        ok.then_some((iid, uid, cid))
    }

    async fn start_process(
        &mut self,
        channel: ChannelId,
        script: String,
        session: &mut Session,
    ) -> Result<(), russh::Error> {
        let Some(t) = self.target.clone() else {
            session.channel_failure(channel)?;
            return Ok(());
        };
        let status: Option<String> = self
            .state
            .db
            .with(|c| c.query_row("SELECT status FROM instances WHERE id=?", [t.instance_id], |r| r.get(0)).optional())
            .ok()
            .flatten();
        let handle = session.handle();
        if status.as_deref() != Some("running") {
            let msg = "This NexShell instance is not running. Start it from the dashboard first.\r\n";
            session.channel_success(channel)?;
            tokio::spawn(async move {
                let _ = handle.extended_data(channel, 1, CryptoVec::from_slice(msg.as_bytes())).await;
                let _ = handle.exit_status_request(channel, 1).await;
                let _ = handle.eof(channel).await;
                let _ = handle.close(channel).await;
            });
            return Ok(());
        }
        let guard = match self.state.terms.acquire(t.user_id, self.state.unlimited_user == Some(t.user_id)) {
            Ok(g) => g,
            Err(e) => {
                session.channel_success(channel)?;
                let msg = format!("{e}\r\n");
                tokio::spawn(async move {
                    let _ = handle.extended_data(channel, 1, CryptoVec::from_slice(msg.as_bytes())).await;
                    let _ = handle.exit_status_request(channel, 1).await;
                    let _ = handle.close(channel).await;
                });
                return Ok(());
            }
        };
        let st = self.channels.entry(channel).or_default();
        let tty = st.pty.is_some();
        let env = st.env.clone();
        match self.state.rt.exec(&t.container, &script, tty, st.pty, env).await {
            Ok((exec_id, mut output, input)) => {
                st.exec_id = Some(exec_id.clone());
                st.input = Some(Arc::new(Mutex::new(input)));
                st._guard = Some(guard);
                session.channel_success(channel)?;
                let rt = self.state.rt.clone();
                tokio::spawn(async move {
                    while let Some(item) = output.next().await {
                        let Ok(out) = item else { break };
                        let r = match out {
                            bollard::container::LogOutput::StdErr { message } => {
                                handle.extended_data(channel, 1, CryptoVec::from_slice(&message)).await
                            }
                            other => handle.data(channel, CryptoVec::from_slice(&other.into_bytes())).await,
                        };
                        if r.is_err() {
                            break;
                        }
                    }
                    let code = rt.exec_exit_code(&exec_id).await.unwrap_or(0);
                    let _ = handle.exit_status_request(channel, code as u32).await;
                    let _ = handle.eof(channel).await;
                    let _ = handle.close(channel).await;
                });
            }
            Err(e) => {
                tracing::warn!("ssh exec failed: {e:#}");
                session.channel_failure(channel)?;
            }
        }
        Ok(())
    }
}

#[async_trait]
impl russh::server::Handler for Conn {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        let key = format!("{}|{}", self.ip, user);
        if self.limiter.blocked(&self.ip) || self.limiter.blocked(&key) {
            return Ok(reject());
        }
        if let Some((iid, uid, cid, Some(hash), _)) = self.lookup(user) {
            if verify_password_async(password.to_string(), hash).await {
                self.limiter.clear(&key);
                self.target = Some(Target { instance_id: iid, user_id: uid, container: cid.unwrap_or_default() });
                self.state.db.audit(Some(uid), "ssh.login", &format!("{user} password"), &self.ip);
                return Ok(Auth::Accept);
            }
        }
        self.limiter.fail(&self.ip);
        self.limiter.fail(&key);
        self.state.db.audit(None, "ssh.login_failed", user, &self.ip);
        Ok(reject())
    }

    async fn auth_publickey_offered(&mut self, user: &str, key: &PublicKey) -> Result<Auth, Self::Error> {
        if self.limiter.blocked(&self.ip) {
            return Ok(reject());
        }
        Ok(if self.key_allowed(user, key).is_some() { Auth::Accept } else { reject() })
    }

    async fn auth_publickey(&mut self, user: &str, key: &PublicKey) -> Result<Auth, Self::Error> {
        match self.key_allowed(user, key) {
            Some((iid, uid, cid)) => {
                self.target = Some(Target { instance_id: iid, user_id: uid, container: cid.unwrap_or_default() });
                self.state.db.audit(Some(uid), "ssh.login", &format!("{user} publickey"), &self.ip);
                Ok(Auth::Accept)
            }
            None => {
                self.limiter.fail(&self.ip);
                Ok(reject())
            }
        }
    }

    async fn channel_open_session(&mut self, channel: Channel<Msg>, _s: &mut Session) -> Result<bool, Self::Error> {
        if self.target.is_none() || self.channels.len() >= 4 {
            return Ok(false);
        }
        self.channels.insert(channel.id(), ChanState::default());
        Ok(true)
    }

    // No port forwarding, agent forwarding or X11: customers must not reach internal infrastructure.
    async fn channel_open_direct_tcpip(&mut self, _c: Channel<Msg>, _h: &str, _p: u32, _oh: &str, _op: u32, _s: &mut Session) -> Result<bool, Self::Error> { Ok(false) }
    async fn tcpip_forward(&mut self, _a: &str, _p: &mut u32, _s: &mut Session) -> Result<bool, Self::Error> { Ok(false) }

    async fn pty_request(&mut self, channel: ChannelId, _term: &str, cols: u32, rows: u32, _pw: u32, _ph: u32, _m: &[(Pty, u32)], session: &mut Session) -> Result<(), Self::Error> {
        let st = self.channels.entry(channel).or_default();
        st.pty = Some((cols.clamp(1, 1000) as u16, rows.clamp(1, 500) as u16));
        session.channel_success(channel)?;
        Ok(())
    }

    async fn env_request(&mut self, channel: ChannelId, name: &str, value: &str, session: &mut Session) -> Result<(), Self::Error> {
        // Allow only locale variables, like OpenSSH's default AcceptEnv.
        if (name == "LANG" || name.starts_with("LC_")) && value.len() < 64 && !value.contains('\0') {
            self.channels.entry(channel).or_default().env.push(format!("{name}={value}"));
        }
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(&mut self, channel: ChannelId, session: &mut Session) -> Result<(), Self::Error> {
        self.start_process(channel, LOGIN_SHELL.to_string(), session).await
    }

    async fn exec_request(&mut self, channel: ChannelId, data: &[u8], session: &mut Session) -> Result<(), Self::Error> {
        let cmd = String::from_utf8_lossy(data).to_string();
        // The command runs inside the customer's own container (same as OpenSSH running it via the user's shell).
        self.start_process(channel, format!("cd /root 2>/dev/null; {cmd}"), session).await
    }

    async fn subsystem_request(&mut self, channel: ChannelId, name: &str, session: &mut Session) -> Result<(), Self::Error> {
        if name == "sftp" {
            self.channels.entry(channel).or_default().pty = None;
            return self.start_process(channel, SFTP_SERVER.to_string(), session).await;
        }
        session.channel_failure(channel)?;
        Ok(())
    }

    async fn window_change_request(&mut self, channel: ChannelId, cols: u32, rows: u32, _pw: u32, _ph: u32, _s: &mut Session) -> Result<(), Self::Error> {
        if let Some(st) = self.channels.get_mut(&channel) {
            st.pty = Some((cols as u16, rows as u16));
            if let Some(id) = &st.exec_id {
                let _ = self.state.rt.resize(id, cols as u16, rows as u16).await;
            }
        }
        Ok(())
    }

    async fn data(&mut self, channel: ChannelId, data: &[u8], _s: &mut Session) -> Result<(), Self::Error> {
        if let Some(input) = self.channels.get(&channel).and_then(|c| c.input.clone()) {
            let mut w = input.lock().await;
            if w.write_all(data).await.is_err() {
                return Ok(());
            }
            let _ = w.flush().await;
        }
        Ok(())
    }

    async fn channel_eof(&mut self, channel: ChannelId, _s: &mut Session) -> Result<(), Self::Error> {
        if let Some(st) = self.channels.get(&channel) {
            if st.pty.is_none() {
                if let Some(input) = st.input.clone() {
                    let _ = input.lock().await.shutdown().await;
                }
            }
        }
        Ok(())
    }

    async fn channel_close(&mut self, channel: ChannelId, _s: &mut Session) -> Result<(), Self::Error> {
        if let Some(st) = self.channels.remove(&channel) {
            if let Some(input) = st.input {
                let mut w = input.lock().await;
                if st.pty.is_some() {
                    let _ = w.write_all(b"\x04").await;
                }
                let _ = w.shutdown().await;
            }
        }
        Ok(())
    }
}

#[allow(dead_code)]
fn _assert_handle_send(_: Handle) {}
