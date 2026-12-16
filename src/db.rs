//! SQLite storage (WAL mode). All money is stored as integer "milli-paise" (1 INR = 100_000 mp)
//! so per-second metering never needs floating point.

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::{Arc, Mutex};

pub const MP_PER_INR: i64 = 100_000;
pub const MP_PER_PAISE: i64 = 1_000;

#[derive(Clone)]
pub struct Db(pub Arc<Mutex<Connection>>);

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY,
    email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pw_hash     TEXT NOT NULL,
    is_admin    INTEGER NOT NULL DEFAULT 0,
    disabled    INTEGER NOT NULL DEFAULT 0,
    balance_mp  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS google_accounts (
    subject TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS instances (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id),
    name          TEXT NOT NULL,
    image_key     TEXT NOT NULL,
    image_ref     TEXT NOT NULL,
    container_id  TEXT,
    ssh_user      TEXT UNIQUE,
    ssh_pw_hash   TEXT,
    cpu_milli     INTEGER NOT NULL,
    mem_mb        INTEGER NOT NULL,
    disk_gb       INTEGER NOT NULL,
    status        TEXT NOT NULL,
    status_note   TEXT,
    run_mp_hour   INTEGER NOT NULL,
    stop_mp_hour  INTEGER NOT NULL,
    total_mp      INTEGER NOT NULL DEFAULT 0,
    last_billed_at INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS instances_user ON instances(user_id);
CREATE INDEX IF NOT EXISTS instances_status ON instances(status);
CREATE TABLE IF NOT EXISTS ssh_keys (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    public_key  TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ssh_keys_user ON ssh_keys(user_id);
-- Append-only ledger. Never UPDATE or DELETE rows here.
CREATE TABLE IF NOT EXISTS ledger (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id),
    amount_mp   INTEGER NOT NULL,
    kind        TEXT NOT NULL,
    ref         TEXT,
    instance_id INTEGER,
    note        TEXT,
    created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_idem ON ledger(kind, ref) WHERE ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TABLE IF NOT EXISTS payments (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id),
    provider      TEXT NOT NULL,
    provider_ref  TEXT NOT NULL,
    amount_paise  INTEGER NOT NULL,
    status        TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    UNIQUE(provider, provider_ref)
);
CREATE TABLE IF NOT EXISTS audit (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER,
    action      TEXT NOT NULL,
    detail      TEXT,
    ip          TEXT,
    created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_time ON audit(created_at);
"#;

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

impl Db {
    pub fn open(path: &str) -> Result<Db> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA cache_size = -8192;
             PRAGMA temp_store = FILE;
             PRAGMA mmap_size = 0;
             PRAGMA journal_size_limit = 16777216;",
        )?;
        conn.execute_batch(SCHEMA)?;
        Ok(Db(Arc::new(Mutex::new(conn))))
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Result<T> {
        let mut c = self.0.lock().unwrap_or_else(|e| e.into_inner());
        Ok(f(&mut c)?)
    }

    pub fn audit(&self, user_id: Option<i64>, action: &str, detail: &str, ip: &str) {
        let _ = self.with(|c| {
            c.execute(
                "INSERT INTO audit(user_id, action, detail, ip, created_at) VALUES (?,?,?,?,?)",
                params![user_id, action, detail, ip, now()],
            )
        });
    }

    /// Insert a ledger row and move the cached balance in the same transaction.
    /// Returns Ok(false) if an entry with the same (kind, ref) already exists (idempotent no-op).
    pub fn post_ledger(
        &self,
        user_id: i64,
        amount_mp: i64,
        kind: &str,
        reference: Option<&str>,
        instance_id: Option<i64>,
        note: &str,
    ) -> Result<bool> {
        self.with(|c| {
            let tx = c.transaction()?;
            let n = tx.execute(
                "INSERT OR IGNORE INTO ledger(user_id, amount_mp, kind, ref, instance_id, note, created_at)
                 VALUES (?,?,?,?,?,?,?)",
                params![user_id, amount_mp, kind, reference, instance_id, note, now()],
            )?;
            if n == 1 {
                tx.execute(
                    "UPDATE users SET balance_mp = balance_mp + ? WHERE id = ?",
                    params![amount_mp, user_id],
                )?;
            }
            tx.commit()?;
            Ok(n == 1)
        })
    }

    pub fn balance(&self, user_id: i64) -> Result<i64> {
        self.with(|c| {
            c.query_row("SELECT balance_mp FROM users WHERE id=?", [user_id], |r| r.get(0))
                .optional()
                .map(|v| v.unwrap_or(0))
        })
    }

    /// Recompute every cached balance from the ledger and report mismatches (integrity check).
    pub fn verify_balances(&self) -> Result<Vec<(i64, i64, i64)>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT u.id, u.balance_mp, COALESCE((SELECT SUM(amount_mp) FROM ledger l WHERE l.user_id=u.id),0)
                 FROM users u",
            )?;
            let rows = st
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))?
                .filter_map(|r| r.ok())
                .filter(|(_, a, b)| a != b)
                .collect();
            Ok(rows)
        })
    }
}
