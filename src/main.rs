//! NexShell — shared-host Linux cloud marketplace. One binary: web UI, JSON API, browser terminal,
//! SSH gateway, metering and billing. Runs comfortably on a 1 GB / 1 vCPU VM.

mod api;
mod auth;
mod config;
mod db;
mod google;
mod host;
mod instances;
mod payments;
mod runtime;
mod sshgw;
mod terminal;

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::Router;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;

#[derive(Clone)]
pub struct AppState {
    pub unlimited_user: Option<i64>,
    pub cfg: Arc<config::Config>,
    pub db: db::Db,
    pub rt: runtime::Runtime,
    pub http: reqwest::Client,
    pub terms: Arc<terminal::TermLimits>,
    pub admission: Arc<tokio::sync::Mutex<()>>,
    pub pulling: Arc<tokio::sync::Mutex<HashSet<String>>>,
    pub api_slots: Arc<tokio::sync::Semaphore>,
    pub started: Instant,
}

macro_rules! asset {
    ($path:literal, $ctype:literal) => {
        (include_bytes!(concat!("../web/", $path)).as_slice(), $ctype)
    };
}

fn asset(path: &str) -> Option<(&'static [u8], &'static str)> {
    Some(match path {
        "/" | "/index.html" => asset!("index.html", "text/html; charset=utf-8"),
        "/app" | "/app/" => asset!("app.html", "text/html; charset=utf-8"),
        "/static/experience.js" => asset!("experience.js", "text/javascript; charset=utf-8"),
        "/static/experience.css" => asset!("experience.css", "text/css; charset=utf-8"),
        "/static/manrope.woff2" => asset!("manrope.woff2", "font/woff2"),
        "/static/style.css" => asset!("style.css", "text/css; charset=utf-8"),
        "/static/xterm.js" => asset!("vendor/xterm.js", "text/javascript; charset=utf-8"),
        "/static/xterm.css" => asset!("vendor/xterm.css", "text/css; charset=utf-8"),
        "/static/addon-fit.js" => asset!("vendor/addon-fit.js", "text/javascript; charset=utf-8"),
        "/static/favicon.svg" => asset!("favicon.svg", "image/svg+xml"),
        _ => return None,
    })
}

async fn static_handler(req: Request) -> Response {
    let path = req.uri().path().to_string();
    match asset(&path) {
        Some((body, ctype)) => {
            let cache = if path.starts_with("/static/") { "public, max-age=3600" } else { "no-cache" };
            ([(header::CONTENT_TYPE, ctype), (header::CACHE_CONTROL, cache)], body).into_response()
        }
        None => (StatusCode::NOT_FOUND, "not found").into_response(),
    }
}

async fn guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    // Bounded concurrency: shed load instead of exhausting memory on a small host.
    let is_ws = req.uri().path().ends_with("/terminal");
    let _permit = if is_ws {
        None
    } else {
        match state.api_slots.clone().try_acquire_owned() {
            Ok(p) => Some(p),
            Err(_) => return (StatusCode::SERVICE_UNAVAILABLE, "server busy, retry shortly").into_response(),
        }
    };
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    h.insert("referrer-policy", HeaderValue::from_static("strict-origin-when-cross-origin"));
    h.insert(
        "content-security-policy",
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; \
             img-src 'self' data: https:; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com; \
             frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        ),
    );
    res
}

fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().with_target(false).init();
    let cfg = config::Config::from_env();
    let workers: usize = std::env::var("WORKER_THREADS").ok().and_then(|v| v.parse().ok()).unwrap_or(2);
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(workers.max(1))
        .max_blocking_threads(4)
        .enable_all()
        .build()?
        .block_on(serve(cfg))
}

async fn serve(cfg: config::Config) -> anyhow::Result<()> {
    std::fs::create_dir_all(&cfg.data_dir)?;
    let db = db::Db::open(&format!("{}/nexshell.db", cfg.data_dir))?;
    let rt = runtime::Runtime::connect(&cfg)?;
    match rt.docker.version().await {
        Ok(v) => tracing::info!("container runtime: Docker {}", v.version.unwrap_or_default()),
        Err(e) => tracing::warn!("Docker is not reachable yet: {e}"),
    }
    // Only the configured, already registered administrator can bypass per-user limits.
    let unlimited_user = db.with(|c| {
        use rusqlite::OptionalExtension;
        c.query_row(
            "SELECT id FROM users WHERE email=? AND is_admin=1 AND disabled=0",
            [cfg.admin_email.as_deref()],
            |row| row.get(0),
        ).optional()
    })?;
    let state = AppState {
        unlimited_user,
        terms: terminal::TermLimits::new(cfg.max_active_terminals, cfg.max_terminals_per_user),
        api_slots: Arc::new(tokio::sync::Semaphore::new(
            std::env::var("MAX_CONCURRENT_API_REQUESTS").ok().and_then(|v| v.parse().ok()).unwrap_or(32),
        )),
        cfg: Arc::new(cfg.clone()),
        db,
        rt,
        http: reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .pool_max_idle_per_host(2)
            .build()?,
        admission: Arc::new(tokio::sync::Mutex::new(())),
        pulling: Arc::new(tokio::sync::Mutex::new(HashSet::new())),
        started: Instant::now(),
    };

    instances::recover(&state).await;
    tokio::spawn(instances::metering_loop(state.clone()));
    {
        let st = state.clone();
        tokio::spawn(async move {
            if let Err(e) = sshgw::run(st).await {
                tracing::error!("SSH gateway stopped: {e:#}");
            }
        });
    }

    let api = Router::new()
        .route("/auth/google", get(google::begin))
        .route("/auth/google/callback", get(google::callback))
        .route("/auth/logout", post(api::logout))
        .route("/me", get(api::me))
        .route("/catalog", get(api::catalog))
        .route("/quote", post(api::quote))
        .route("/instances", get(api::list_instances).post(api::create_instance))
        .route("/instances/{id}", delete(api::delete_instance))
        .route("/instances/{id}/terminal", get(terminal::ws_terminal))
        .route("/instances/{id}/{action}", post(api::instance_action))
        .route("/keys", get(api::list_keys).post(api::add_key))
        .route("/keys/{id}", delete(api::delete_key))
        .route("/ledger", get(api::ledger))
        .route("/pay/razorpay/order", post(api::razorpay_order))
        .route("/pay/razorpay/verify", post(api::razorpay_verify))
        .route("/pay/stripe/checkout", post(api::stripe_checkout))
        .route("/admin/stats", get(api::admin_stats))
        .route("/admin/users", get(api::admin_users))
        .route("/admin/users/{id}/credit", post(api::admin_credit))
        .route("/admin/users/{id}/toggle", post(api::admin_user_toggle))
        .route("/admin/instances", get(api::admin_instances))
        .route("/admin/instances/{id}/{action}", post(api::admin_instance_action))
        .route("/admin/images", get(api::admin_images))
        .route("/admin/images/{key}/pull", post(api::admin_pull))
        .route("/admin/audit", get(api::admin_audit));

    let app = Router::new()
        .nest("/api", api)
        .route("/webhooks/razorpay", post(api::webhook_razorpay))
        .route("/webhooks/stripe", post(api::webhook_stripe))
        .route("/healthz", get(api::health))
        .fallback(static_handler)
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind(&state.cfg.listen).await?;
    tracing::info!("NexShell web listening on {} (public URL {})", state.cfg.listen, state.cfg.public_url);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            #[cfg(unix)]
            {
                let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
                tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
            }
            #[cfg(not(unix))]
            tokio::signal::ctrl_c().await.expect("listen for Ctrl+C");
            tracing::info!("shutting down");
        })
        .await?;
    // Final metering pass so no usage is lost on restart.
    let ids: Vec<i64> = state
        .db
        .with(|c| {
            let mut st = c.prepare("SELECT id FROM instances WHERE status IN ('running','stopped')")?;
            let v = st.query_map([], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
            Ok(v)
        })
        .unwrap_or_default();
    for id in ids {
        let _ = instances::settle(&state, id);
    }
    Ok(())
}
