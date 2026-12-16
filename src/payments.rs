//! Wallet recharge through Razorpay (UPI, cards, netbanking) and Stripe Checkout.
//! Credits are granted only after server-side signature verification, exactly once per payment.

use anyhow::{anyhow, bail, Result};
use hmac::{Hmac, Mac};
use rusqlite::params;
use sha2::Sha256;

use crate::db::{now, MP_PER_PAISE};
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

pub fn hmac_hex(secret: &str, msg: &[u8]) -> String {
    let mut m = HmacSha256::new_from_slice(secret.as_bytes()).expect("hmac key");
    m.update(msg);
    hex::encode(m.finalize().into_bytes())
}

fn ct_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn validate_amount(inr: i64) -> Result<i64> {
    if !(10..=50_000).contains(&inr) {
        bail!("amount must be between ₹10 and ₹50,000");
    }
    Ok(inr * 100)
}

/// Marks a pending payment paid and credits the wallet atomically. Idempotent.
pub fn complete(state: &AppState, provider: &str, provider_ref: &str, paid_paise: Option<i64>) -> Result<bool> {
    state.db.with(|c| {
        let tx = c.transaction()?;
        let row: Option<(i64, i64)> = rusqlite::OptionalExtension::optional(tx.query_row(
            "SELECT user_id, amount_paise FROM payments WHERE provider=? AND provider_ref=? AND status='pending'",
            params![provider, provider_ref],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ))?;
        let Some((uid, amount)) = row else { return Ok(false) };
        if let Some(p) = paid_paise {
            if p != amount {
                tx.execute(
                    "UPDATE payments SET status='amount_mismatch' WHERE provider=? AND provider_ref=?",
                    params![provider, provider_ref],
                )?;
                tx.commit()?;
                return Ok(false);
            }
        }
        tx.execute(
            "UPDATE payments SET status='paid' WHERE provider=? AND provider_ref=? AND status='pending'",
            params![provider, provider_ref],
        )?;
        let n = tx.execute(
            "INSERT OR IGNORE INTO ledger(user_id,amount_mp,kind,ref,note,created_at) VALUES (?,?,?,?,?,?)",
            params![uid, amount * MP_PER_PAISE, "recharge", format!("{provider}:{provider_ref}"), format!("{provider} payment"), now()],
        )?;
        if n == 1 {
            tx.execute("UPDATE users SET balance_mp = balance_mp + ? WHERE id=?", params![amount * MP_PER_PAISE, uid])?;
        }
        tx.commit()?;
        Ok(n == 1)
    })
}

// ---------------- Razorpay ----------------

pub async fn razorpay_order(state: &AppState, user_id: i64, amount_inr: i64) -> Result<serde_json::Value> {
    let (Some(kid), Some(sec)) = (&state.cfg.razorpay_key_id, &state.cfg.razorpay_key_secret) else {
        bail!("Razorpay is not configured");
    };
    let paise = validate_amount(amount_inr)?;
    let receipt = format!("nx-{}-{}", user_id, crate::auth::random_token(6));
    let resp = state
        .http
        .post("https://api.razorpay.com/v1/orders")
        .basic_auth(kid, Some(sec))
        .json(&serde_json::json!({"amount": paise, "currency": "INR", "receipt": receipt, "notes": {"user_id": user_id.to_string()}}))
        .send()
        .await?;
    let status = resp.status();
    let v: serde_json::Value = resp.json().await?;
    if !status.is_success() {
        bail!("Razorpay error: {}", v["error"]["description"].as_str().unwrap_or("unknown"));
    }
    let order_id = v["id"].as_str().ok_or_else(|| anyhow!("no order id"))?.to_string();
    state.db.with(|c| {
        c.execute(
            "INSERT INTO payments(user_id,provider,provider_ref,amount_paise,status,created_at) VALUES (?,?,?,?,'pending',?)",
            params![user_id, "razorpay", order_id, paise, now()],
        )
    })?;
    Ok(serde_json::json!({"order_id": order_id, "amount": paise, "currency": "INR", "key_id": kid}))
}

/// Checkout handler callback: signature = HMAC_SHA256(key_secret, order_id + "|" + payment_id)
pub fn razorpay_verify(state: &AppState, user_id: i64, order_id: &str, payment_id: &str, signature: &str) -> Result<bool> {
    let Some(sec) = &state.cfg.razorpay_key_secret else { bail!("Razorpay is not configured") };
    let expected = hmac_hex(sec, format!("{order_id}|{payment_id}").as_bytes());
    if !ct_eq(&expected, signature) {
        bail!("invalid payment signature");
    }
    let owner: Option<i64> = state.db.with(|c| {
        rusqlite::OptionalExtension::optional(c.query_row(
            "SELECT user_id FROM payments WHERE provider='razorpay' AND provider_ref=?",
            [order_id],
            |r| r.get(0),
        ))
    })?;
    if owner != Some(user_id) {
        bail!("unknown order");
    }
    complete(state, "razorpay", order_id, None)
}

/// Webhook (payment.captured / order.paid): X-Razorpay-Signature = HMAC_SHA256(webhook_secret, raw body)
pub fn razorpay_webhook(state: &AppState, body: &[u8], sig: &str) -> Result<()> {
    let Some(sec) = &state.cfg.razorpay_webhook_secret else { bail!("webhook secret not configured") };
    if !ct_eq(&hmac_hex(sec, body), sig) {
        bail!("bad signature");
    }
    let v: serde_json::Value = serde_json::from_slice(body)?;
    let ev = v["event"].as_str().unwrap_or("");
    if ev == "payment.captured" || ev == "order.paid" {
        let p = &v["payload"]["payment"]["entity"];
        if let Some(order) = p["order_id"].as_str() {
            complete(state, "razorpay", order, p["amount"].as_i64())?;
        }
    }
    Ok(())
}

// ---------------- Stripe ----------------

pub async fn stripe_checkout(state: &AppState, user_id: i64, amount_inr: i64) -> Result<String> {
    let Some(sk) = &state.cfg.stripe_secret_key else { bail!("Stripe is not configured") };
    let paise = validate_amount(amount_inr)?;
    let base = state.cfg.public_url.trim_end_matches('/');
    let uid = user_id.to_string();
    let amt = paise.to_string();
    let success = format!("{base}/app#billing?paid=1");
    let cancel = format!("{base}/app#billing");
    let form: Vec<(&str, &str)> = vec![
        ("mode", "payment"),
        ("success_url", &success),
        ("cancel_url", &cancel),
        ("client_reference_id", &uid),
        ("metadata[user_id]", &uid),
        ("line_items[0][quantity]", "1"),
        ("line_items[0][price_data][currency]", "inr"),
        ("line_items[0][price_data][unit_amount]", &amt),
        ("line_items[0][price_data][product_data][name]", "NexShell compute credits"),
    ];
    let body = serde_urlencoded_pairs(&form);
    let resp = state
        .http
        .post("https://api.stripe.com/v1/checkout/sessions")
        .bearer_auth(sk)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await?;
    let status = resp.status();
    let v: serde_json::Value = resp.json().await?;
    if !status.is_success() {
        bail!("Stripe error: {}", v["error"]["message"].as_str().unwrap_or("unknown"));
    }
    let sid = v["id"].as_str().ok_or_else(|| anyhow!("no session id"))?;
    state.db.with(|c| {
        c.execute(
            "INSERT INTO payments(user_id,provider,provider_ref,amount_paise,status,created_at) VALUES (?,?,?,?,'pending',?)",
            params![user_id, "stripe", sid, paise, now()],
        )
    })?;
    Ok(v["url"].as_str().unwrap_or_default().to_string())
}

fn serde_urlencoded_pairs(pairs: &[(&str, &str)]) -> String {
    fn enc(s: &str) -> String {
        s.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect()
    }
    pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

/// Stripe-Signature: t=TIMESTAMP,v1=HMAC_SHA256(whsec, "TIMESTAMP.BODY"); 5-minute tolerance.
pub fn stripe_webhook(state: &AppState, body: &[u8], header: &str) -> Result<()> {
    let Some(sec) = &state.cfg.stripe_webhook_secret else { bail!("webhook secret not configured") };
    let mut t = "";
    let mut sigs = vec![];
    for part in header.split(',') {
        let mut kv = part.splitn(2, '=');
        match (kv.next(), kv.next()) {
            (Some("t"), Some(v)) => t = v,
            (Some("v1"), Some(v)) => sigs.push(v),
            _ => {}
        }
    }
    let ts: i64 = t.parse().map_err(|_| anyhow!("bad timestamp"))?;
    if (now() - ts).abs() > 300 {
        bail!("timestamp outside tolerance");
    }
    let mut signed = t.as_bytes().to_vec();
    signed.push(b'.');
    signed.extend_from_slice(body);
    let expected = hmac_hex(sec, &signed);
    if !sigs.iter().any(|s| ct_eq(s, &expected)) {
        bail!("bad signature");
    }
    let v: serde_json::Value = serde_json::from_slice(body)?;
    if v["type"] == "checkout.session.completed" || v["type"] == "checkout.session.async_payment_succeeded" {
        let o = &v["data"]["object"];
        if o["payment_status"] == "paid" {
            if let Some(id) = o["id"].as_str() {
                complete(state, "stripe", id, o["amount_total"].as_i64())?;
            }
        }
    }
    Ok(())
}
