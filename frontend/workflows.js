/* NexShell dashboard — dependency-free SPA (xterm.js for terminals). */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const inr = (mp) =>
  "₹" +
  (Number(mp || 0) / 100000).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const when = (t) => new Date(t * 1000).toLocaleString();
const memLabel = (m) => (m >= 1024 ? m / 1024 + " GB" : m + " MB");
const cpuLabel = (c) => c / 1000 + " vCPU";

const S = {
  me: null,
  catalog: null,
  instances: [],
  route: "instances",
  pick: null,
  timer: null,
};

async function api(path, opts = {}) {
  const init = {
    method: opts.method || "GET",
    headers: { "X-NexShell": "1" },
    credentials: "same-origin",
  };
  if (opts.body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  const r = await fetch("/api" + path, init);
  let data = null;
  try {
    data = await r.json();
  } catch (_) {}
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith("/auth")) {
      S.me = null;
      go("login");
    }
    throw new Error(
      (data && data.error) ||
        (await Promise.resolve(r.statusText)) ||
        "request failed",
    );
  }
  return data;
}

function toast(msg, kind = "") {
  window.dispatchEvent(new CustomEvent("nx-notice", { detail: msg }));
  const d = document.createElement("div");
  d.className = kind;
  d.textContent = msg;
  $("#toast").appendChild(d);
  setTimeout(() => d.remove(), 5000);
}

function copyBtn(text) {
  return `<button class="sm ghost" data-copy="${esc(text)}">Copy</button>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy]");
  if (b) {
    navigator.clipboard
      .writeText(b.dataset.copy)
      .then(() => toast("Copied", "ok"));
  }
});

function go(route) {
  location.hash = route;
}
function layout(inner) {
  const host = $("#legacy");
  if (host) host.innerHTML = inner;
}
async function refreshMe() {
  S.me = await api("/me");
}

// ---------------------------------------------------------------- instances
function instancesView() {
  window.dispatchEvent(new Event("nx-refresh"));
}
async function instanceAction(act, id, btn) {
  const inst = S.instances.find((i) => i.id === id);
  if (act === "term") return openTerminal(inst);
  if (act === "terminate") {
    const typed = prompt(
      `Delete "${inst.name}" permanently? Its disk and files will be destroyed.\nType the instance name to confirm:`,
    );
    if (typed !== inst.name) return;
    btn.disabled = true;
    try {
      await api(`/instances/${id}`, { method: "DELETE" });
      toast("Instance deleted", "ok");
    } catch (e) {
      toast(e.message, "bad");
    }
    return instancesView();
  }
  btn.disabled = true;
  try {
    const r = await api(`/instances/${id}/${act}`, { method: "POST" });
    if (act === "reset-password")
      showCreds(inst, r.password, "New SSH password");
    else
      toast(
        `Instance ${act === "stop" ? "stopped" : act === "start" ? "started" : "restarted"}`,
        "ok",
      );
  } catch (e) {
    toast(e.message, "bad");
  }
  await refreshMe();
  if (act !== "reset-password") instancesView();
  else btn.disabled = false;
}

function showCreds(inst, password, title) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="card modal">
    <h3>${esc(title)}</h3>
    <div class="notice warn" style="margin-bottom:14px">This password is shown <b>only once</b>. Copy it now. You can reset it later, or add an SSH key for passwordless login.</div>
    <div class="field"><label>SSH command</label><div class="copy"><span>${esc(inst.ssh_command)}</span>${copyBtn(inst.ssh_command)}</div></div>
    <div class="grid g2">
      <div class="field"><label>Username</label><div class="copy"><span>${esc(inst.ssh_user)}</span>${copyBtn(inst.ssh_user)}</div></div>
      <div class="field"><label>Password</label><div class="copy"><span id="sshsecret">••••••••••••</span><button id="showsecret">Show</button>${copyBtn(password)}</div></div>
    </div>
    <p class="small muted">Works from Windows PowerShell, Windows Terminal, macOS, Linux, PuTTY (host <code>${esc(inst.ssh_host)}</code>, port <code>${esc(inst.ssh_port)}</code>) and VS Code Remote-SSH (needs a glibc distro such as Ubuntu or Debian with ≥512 MB RAM).</p>
    <div class="row" style="justify-content:flex-end"><button class="primary" id="cdone">I've saved it</button></div>
  </div>`;
  document.body.appendChild(bg);
  $("#showsecret", bg).onclick = (e) => {
    const visible = e.target.textContent === "Show";
    $("#sshsecret", bg).textContent = visible ? password : "••••••••••••";
    e.target.textContent = visible ? "Hide" : "Show";
  };
  $("#cdone", bg).onclick = () => bg.remove();
}

// ---------------------------------------------------------------- deploy
function priceMp(c, cpu, mem, disk) {
  const p = c.prices_paise_hour;
  return (
    cpu * p.vcpu +
    Math.floor((mem * p.gb_ram * 1000) / 1024) +
    disk * p.gb_disk * 1000 +
    p.platform * 1000
  );
}

async function newView() {
  S.catalog = await api("/catalog");
  const c = S.catalog;
  if (!S.pick)
    S.pick = { image: c.images[0].key, cpu: 250, mem: 256, disk: 2, name: "" };
  const P = S.pick;
  const img = c.images.find((i) => i.key === P.image) || c.images[0];
  const cap = c.capacity;
  const memOk = (m) => m <= cap.free_mem_mb && m >= img.min_mem_mb;
  const cpuOk = (x) => x <= cap.free_cpu_milli;
  if (!memOk(P.mem)) {
    const m = c.mem.find(memOk);
    if (m) P.mem = m;
  }
  if (!cpuOk(P.cpu)) {
    const x = c.cpu.find(cpuOk);
    if (x) P.cpu = x;
  }
  const price = S.me.unlimited ? 0 : priceMp(c, P.cpu, P.mem, P.disk);
  const canDeploy =
    memOk(P.mem) &&
    cpuOk(P.cpu) &&
    (S.me.unlimited || S.me.balance_mp >= price);
  layout(`
    <div class="head"><h2>Deploy an instance</h2></div>
    <div class="grid config">
      <div class="grid">
        <div class="card"><label>1 · Linux distribution</label><div class="opt-grid">
          ${c.images.map((i) => `<div class="opt ${i.key === P.image ? "on" : ""}" data-k="image" data-v="${esc(i.key)}"><div class="t">${esc(i.label)}</div><div class="s">min ${i.min_mem_mb} MB</div></div>`).join("")}
        </div></div>
        <div class="card"><label>2 · CPU</label><div class="opt-grid">
          ${c.cpu.map((x) => `<div class="opt ${x === P.cpu ? "on" : ""} ${cpuOk(x) ? "" : "off"}" data-k="cpu" data-v="${x}"><div class="t">${cpuLabel(x)}</div><div class="s">${cpuOk(x) ? "shared core quota" : "unavailable"}</div></div>`).join("")}
        </div></div>
        <div class="card"><label>3 · Memory (dedicated)</label><div class="opt-grid">
          ${c.mem.map((m) => `<div class="opt ${m === P.mem ? "on" : ""} ${memOk(m) ? "" : "off"}" data-k="mem" data-v="${m}"><div class="t">${memLabel(m)}</div><div class="s">${m < img.min_mem_mb ? "below distro minimum" : m > cap.free_mem_mb ? "no capacity" : "available"}</div></div>`).join("")}
        </div>
        <p class="small dim" style="margin:10px 0 0">Host capacity right now: ${cap.free_mem_mb} MB RAM and ${cpuLabel(cap.free_cpu_milli)} free. RAM is never oversold.</p></div>
        <div class="card"><label>4 · Persistent disk (/root)</label><div class="opt-grid">
          ${c.disk.map((d) => `<div class="opt ${d === P.disk ? "on" : ""}" data-k="disk" data-v="${d}"><div class="t">${d} GB</div><div class="s">kept while stopped</div></div>`).join("")}
        </div></div>
        <div class="card"><label>5 · GPU / CUDA</label>
          ${
            c.gpu.available
              ? `<div class="notice ok">NVIDIA GPU detected on this host. GPU allocation is managed by the operator.</div>`
              : `<div class="notice">This host has no NVIDIA GPU, so CUDA is not offered. CPU-only environment.</div>`
          }
        </div>
      </div>
      <div class="card summary">
        <div class="field"><label>Instance name</label><input id="iname" placeholder="my-lab" maxlength="40" value="${esc(P.name)}"></div>
        <table class="small"><tbody>
          <tr><td class="muted">Distribution</td><td>${esc(img.label)}</td></tr>
          <tr><td class="muted">CPU</td><td>${cpuLabel(P.cpu)}</td></tr>
          <tr><td class="muted">RAM</td><td>${memLabel(P.mem)}</td></tr>
          <tr><td class="muted">Disk</td><td>${P.disk} GB</td></tr>
          <tr><td class="muted">Access</td><td>Browser + SSH</td></tr>
        </tbody></table>
        <div style="margin:16px 0 4px" class="stat"><div class="k">Price while running</div><div class="v">${inr(price)}<span class="small muted"> / hour</span></div></div>
        <div class="small dim">Stopped: ${inr(S.me.unlimited ? 0 : P.disk * c.prices_paise_hour.gb_disk * 1000)}/hour (disk only). Billed per second.</div>
        ${!S.me.unlimited && S.me.balance_mp < price ? `<div class="notice warn" style="margin-top:12px">Your wallet must cover at least one hour (${inr(price)}). <a href="#billing">Add credit</a></div>` : ""}
        <p class="small">24 hours · ${inr(price * 24)}<br>30 days · ${inr(price * 720)}<br>Wallet · ${S.me.unlimited ? "Unlimited" : inr(S.me.balance_mp)}</p>
        <button class="primary" id="deploy" style="width:100%;justify-content:center;margin-top:14px" ${canDeploy ? "" : "disabled"}>Deploy instance</button>
      </div>
    </div>`);
  document.querySelectorAll(".opt").forEach((o) => {
    o.tabIndex = 0;
    o.setAttribute("role", "button");
    o.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        o.click();
      }
    };
  });
  document.querySelectorAll(".opt[data-k]").forEach(
    (o) =>
      (o.onclick = () => {
        if (o.classList.contains("off")) return;
        P.name = $("#iname").value;
        P[o.dataset.k] = o.dataset.k === "image" ? o.dataset.v : +o.dataset.v;
        newView();
      }),
  );
  $("#deploy").onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Deploying…";
    P.name = $("#iname").value || img.key.split("-")[0] + "-lab";
    try {
      const r = await api("/instances", {
        method: "POST",
        body: {
          name: P.name,
          image: P.image,
          cpu_milli: P.cpu,
          mem_mb: P.mem,
          disk_gb: P.disk,
        },
      });
      S.pick = null;
      go("instances");
      showCreds(r, r.initial_password, "Your instance is being created");
    } catch (err) {
      toast(err.message, "bad");
      e.target.disabled = false;
      e.target.textContent = "Deploy instance";
    }
  };
}

// ---------------------------------------------------------------- keys
async function keysView() {
  const keys = await api("/keys");
  layout(`
    <div class="head"><h2>SSH keys</h2></div>
    <div class="grid g2" style="align-items:start">
      <div class="card">
        <h3>Your keys</h3>
        <p class="small muted">Keys work for every instance you own: <code>ssh userNNNN@${esc(S.me.ssh.host)} -p ${esc(S.me.ssh.port)}</code></p>
        ${keys.length ? `<table><tbody>${keys.map((k) => `<tr><td><b>${esc(k.name)}</b><div class="small dim mono">${esc(k.fingerprint)}</div></td><td style="text-align:right"><button class="sm danger ghost" data-del="${k.id}">Remove</button></td></tr>`).join("")}</tbody></table>` : `<p class="dim">No keys yet.</p>`}
      </div>
      <form class="card" id="kf">
        <h3>Add a public key</h3>
        <div class="field"><label>Name</label><input name="name" placeholder="laptop" maxlength="60"></div>
        <div class="field"><label>Public key</label><textarea name="pk" placeholder="ssh-ed25519 AAAA... you@laptop" required></textarea></div>
        <p class="small dim">Create one with <code>ssh-keygen -t ed25519</code>, then paste the contents of <code>~/.ssh/id_ed25519.pub</code>.</p>
        <button class="primary">Add key</button>
      </form>
    </div>`);
  document.querySelectorAll("[data-del]").forEach(
    (b) =>
      (b.onclick = async () => {
        await api("/keys/" + b.dataset.del, { method: "DELETE" });
        keysView();
      }),
  );
  $("#kf").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api("/keys", {
        method: "POST",
        body: { name: f.get("name"), public_key: f.get("pk") },
      });
      toast("Key added", "ok");
      keysView();
    } catch (err) {
      toast(err.message, "bad");
    }
  };
}

// ---------------------------------------------------------------- billing
function loadScript(src) {
  return new Promise((ok, fail) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = fail;
    document.head.appendChild(s);
  });
}

async function billingView() {
  await refreshMe();
  const led = await api("/ledger");
  const pay = S.me.payments;
  layout(`
    <div class="head"><h2>Billing</h2></div>
    ${location.hash.includes("paid=1") ? `<div class="notice ok" style="margin-bottom:14px">Payment received. Credit appears as soon as the payment provider confirms it, usually within a few seconds.</div>` : ""}
    <div class="grid g2" style="align-items:start">
      <div class="card">
        <div class="stat"><div class="k">Wallet balance</div><div class="v">${S.me.unlimited ? "Unlimited" : inr(S.me.balance_mp)}</div></div>
        <p class="small muted">${S.me.unlimited ? "Admin usage is free. Host capacity limits still apply." : "Running instances are charged per second. When the balance reaches zero, instances are stopped automatically and their disks are kept."}</p>
      </div>
      <div class="card">
        <h3>Add credit</h3>
        ${
          pay.razorpay || pay.stripe
            ? `
        <div class="field"><label>Amount (₹)</label><input id="amt" type="number" min="10" max="50000" step="1" value="200"></div>
        <div class="row">
          ${pay.razorpay ? `<button class="primary" id="rzp">Pay with UPI / Card (Razorpay)</button>` : ""}
          ${pay.stripe ? `<button id="stp">Pay with card (Stripe)</button>` : ""}
        </div>`
            : `<div class="notice">Online payments are not configured on this server yet. Ask the administrator to add credit to your account.</div>`
        }
      </div>
    </div>
    <div class="card" style="margin-top:14px">
      <h3>Transactions</h3>
      <table><thead><tr><th>Date</th><th>Type</th><th>Details</th><th style="text-align:right">Amount</th></tr></thead><tbody>
      ${
        led
          .map(
            (
              l,
            ) => `<tr><td class="small">${when(l.created_at)}</td><td>${esc(l.kind)}</td><td class="small muted">${l.instance_id ? "instance #" + l.instance_id + " · " : ""}${esc(l.note || "")}</td>
        <td style="text-align:right;color:${l.amount_mp < 0 ? "var(--text)" : "var(--accent)"}" class="mono">${l.amount_mp < 0 ? "−" : "+"}${inr(Math.abs(l.amount_mp))}</td></tr>`,
          )
          .join("") ||
        `<tr><td colspan="4" class="dim">No transactions yet.</td></tr>`
      }
      </tbody></table>
    </div>`);
  const amt = () => Math.round(+($("#amt")?.value || 0));
  if ($("#rzp"))
    $("#rzp").onclick = async () => {
      try {
        const o = await api("/pay/razorpay/order", {
          method: "POST",
          body: { amount_inr: amt() },
        });
        await loadScript("https://checkout.razorpay.com/v1/checkout.js");
        const rz = new window.Razorpay({
          key: o.key_id,
          order_id: o.order_id,
          amount: o.amount,
          currency: "INR",
          name: "NexShell",
          description: "Compute credits",
          prefill: { email: S.me.email },
          theme: { color: "#3ee0a1" },
          handler: async (resp) => {
            try {
              await api("/pay/razorpay/verify", { method: "POST", body: resp });
              toast("Payment successful, credit added", "ok");
            } catch (e) {
              toast(e.message, "bad");
            }
            billingView();
          },
        });
        rz.open();
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  if ($("#stp"))
    $("#stp").onclick = async () => {
      try {
        const r = await api("/pay/stripe/checkout", {
          method: "POST",
          body: { amount_inr: amt() },
        });
        location.href = r.url;
      } catch (e) {
        toast(e.message, "bad");
      }
    };
}

// ---------------------------------------------------------------- account
function accountView() {
  layout(`
    <div class="head"><h2>Account</h2><button id="logout">Sign out</button></div>
    <div class="grid g2" style="align-items:start">
      <div class="card"><h3>Profile</h3><p class="muted">${esc(S.me.email)}${S.me.is_admin ? ' · <span class="pill running">admin</span>' : ""}</p></div>
      <div class="card"><h3>Sign-in</h3><p class="muted">Managed by Google</p></div>
    </div>`);
  $("#logout").onclick = async () => {
    await api("/auth/logout", { method: "POST" });
    location.href = "/";
  };
}

// ---------------------------------------------------------------- admin
function bar(used, total) {
  const p = total ? Math.min(100, (used / total) * 100) : 0;
  return `<div class="bar"><i style="width:${p.toFixed(1)}%;${p > 85 ? "background:var(--bad)" : p > 65 ? "background:var(--warn)" : ""}"></i></div>`;
}

async function adminView() {
  const [st, users, insts, images, audit] = await Promise.all([
    api("/admin/stats"),
    api("/admin/users"),
    api("/admin/instances"),
    api("/admin/images"),
    api("/admin/audit"),
  ]);
  const h = st.host,
    cp = st.control_plane,
    cap = st.capacity,
    n = st.counts;
  layout(`
    <div class="head"><h2>Administration</h2><button id="arefresh">Refresh</button></div>
    ${cp.docker ? "" : `<div class="notice bad" style="margin-bottom:14px">The container runtime (Docker) is not reachable.</div>`}
    ${cp.ledger_mismatches ? `<div class="notice bad" style="margin-bottom:14px">${cp.ledger_mismatches} wallet balance(s) do not match the ledger.</div>` : ""}
    <div class="grid g4">
      <div class="card stat"><div class="k">Host RAM available</div><div class="v">${h.mem_available_mb} / ${h.mem_total_mb} MB</div>${bar(h.mem_total_mb - h.mem_available_mb, h.mem_total_mb)}</div>
      <div class="card stat"><div class="k">RAM committed to instances</div><div class="v">${cap.committed_mem_mb} MB</div><div class="small dim">${cap.free_mem_mb} MB admissible · ${cap.reserve_mb} MB reserved</div>${bar(cap.committed_mem_mb, cap.committed_mem_mb + cap.free_mem_mb)}</div>
      <div class="card stat"><div class="k">CPU committed</div><div class="v">${cpuLabel(cap.committed_cpu_milli)} / ${cpuLabel(cap.host_cpu_milli)}</div><div class="small dim">load ${h.load.map((x) => x.toFixed(2)).join(" ")} · ${h.cpus} cores · ${esc(h.arch)}</div>${bar(cap.committed_cpu_milli, cap.host_cpu_milli)}</div>
      <div class="card stat"><div class="k">Disk free</div><div class="v">${(h.disk_avail_mb / 1024).toFixed(1)} GB</div>${bar(h.disk_total_mb - h.disk_avail_mb, h.disk_total_mb)}</div>
      <div class="card stat"><div class="k">Control plane memory</div><div class="v">${cp.rss_mb.toFixed(1)} MB</div><div class="small dim">DB ${(cp.db_bytes / 1024).toFixed(0)} KB · up ${Math.floor(cp.uptime_s / 60)} min</div></div>
      <div class="card stat"><div class="k">Instances</div><div class="v">${n.running} running</div><div class="small dim">${n.stopped} stopped · ${n.failed} failed · ${cp.active_terminals} open terminals</div></div>
      <div class="card stat"><div class="k">Users</div><div class="v">${n.users}</div><div class="small dim">wallets hold ${inr(n.balances_mp)}</div></div>
      <div class="card stat"><div class="k">Revenue (recharges)</div><div class="v">${inr(n.revenue_mp)}</div><div class="small dim">usage billed ${inr(n.usage_mp)}</div></div>
    </div>
    <div class="card" style="margin-top:14px"><h3>GPU</h3>${st.gpu.available ? st.gpu.gpus.map((g) => `<div class="mono small">${esc(g.name)} · ${esc(g.mem_used_mb)}/${esc(g.mem_total_mb)} MB · ${esc(g.util_pct)}% · driver ${esc(g.driver)}</div>`).join("") : `<p class="muted small">No NVIDIA GPU detected (nvidia-smi unavailable). CUDA is not offered on this host.</p>`}</div>
    <div class="card" style="margin-top:14px"><h3>Linux images</h3><p class="small muted">Images are downloaded once and shared read-only by all instances. Pre-pull popular ones so first deploys are fast.</p>
      <table><tbody>${images
        .map(
          (
            i,
          ) => `<tr><td><b>${esc(i.label)}</b><div class="small dim mono">${esc(i.reference)}</div></td><td>${i.pulled ? '<span class="pill running">ready</span>' : i.pulling ? '<span class="pill provisioning">downloading</span>' : '<span class="pill">not downloaded</span>'}</td>
      <td style="text-align:right">${i.pulled || i.pulling ? "" : `<button class="sm" data-pull="${esc(i.key)}">Download</button>`}</td></tr>`,
        )
        .join("")}</tbody></table></div>
    <div class="card" style="margin-top:14px"><h3>Users</h3>
      <table><thead><tr><th>User</th><th>Balance</th><th>Instances</th><th>Joined</th><th></th></tr></thead><tbody>
      ${users
        .map(
          (
            u,
          ) => `<tr><td>${esc(u.email)} ${u.is_admin ? '<span class="pill running">admin</span>' : ""} ${u.disabled ? '<span class="pill error">disabled</span>' : ""}</td><td class="mono">${S.me.unlimited && S.me.id === u.id ? "Unlimited" : inr(u.balance_mp)}</td><td>${u.instances}</td><td class="small">${when(u.created_at)}</td>
        <td style="text-align:right"><button class="sm" data-credit="${u.id}" data-email="${esc(u.email)}">Credit</button> <button class="sm ghost" data-toggle="${u.id}">${u.disabled ? "Enable" : "Disable"}</button></td></tr>`,
        )
        .join("")}
      </tbody></table></div>
    <div class="card" style="margin-top:14px"><h3>All instances</h3>
      <table><thead><tr><th>#</th><th>Owner</th><th>Image</th><th>Size</th><th>Status</th><th>Spent</th><th></th></tr></thead><tbody>
      ${
        insts
          .map(
            (
              i,
            ) => `<tr><td class="mono">${i.id}</td><td class="small">${esc(i.email)}</td><td class="small">${esc(i.image_label)}</td><td class="small">${cpuLabel(i.cpu_milli)} · ${memLabel(i.mem_mb)}</td><td>${statusPill(i.status)}</td><td class="mono small">${inr(i.total_mp)}</td>
        <td style="text-align:right">${i.status === "running" ? `<button class="sm" data-astop="${i.id}">Stop</button>` : ""} <button class="sm danger ghost" data-aterm="${i.id}">Terminate</button></td></tr>`,
          )
          .join("") || `<tr><td colspan="7" class="dim">None</td></tr>`
      }
      </tbody></table></div>
    <div class="card" style="margin-top:14px"><h3>Audit log</h3>
      <table><tbody>${audit.map((a) => `<tr><td class="small">${when(a.created_at)}</td><td class="mono small">${esc(a.action)}</td><td class="small">${esc(a.email || "")}</td><td class="small muted">${esc(a.detail || "")}</td><td class="small dim mono">${esc(a.ip || "")}</td></tr>`).join("")}</tbody></table></div>
  `);
  $("#arefresh").onclick = adminView;
  document.querySelectorAll("[data-pull]").forEach(
    (b) =>
      (b.onclick = async () => {
        await api(`/admin/images/${b.dataset.pull}/pull`, { method: "POST" });
        toast("Download started", "ok");
        setTimeout(adminView, 800);
      }),
  );
  document.querySelectorAll("[data-credit]").forEach(
    (b) =>
      (b.onclick = async () => {
        const v = prompt(
          `Credit (₹) for ${b.dataset.email}. Use a negative number to debit.`,
          "100",
        );
        if (!v) return;
        const note = prompt("Note for the ledger", "manual credit") || "";
        try {
          await api(`/admin/users/${b.dataset.credit}/credit`, {
            method: "POST",
            body: { amount_inr: parseFloat(v), note },
          });
          toast("Ledger updated", "ok");
          await refreshMe();
          adminView();
        } catch (e) {
          toast(e.message, "bad");
        }
      }),
  );
  document.querySelectorAll("[data-toggle]").forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await api(`/admin/users/${b.dataset.toggle}/toggle`, {
            method: "POST",
          });
          adminView();
        } catch (e) {
          toast(e.message, "bad");
        }
      }),
  );
  document.querySelectorAll("[data-astop]").forEach(
    (b) =>
      (b.onclick = async () => {
        await api(`/admin/instances/${b.dataset.astop}/stop`, {
          method: "POST",
        });
        adminView();
      }),
  );
  document.querySelectorAll("[data-aterm]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (
          !confirm(
            "Terminate instance #" + b.dataset.aterm + " and destroy its disk?",
          )
        )
          return;
        await api(`/admin/instances/${b.dataset.aterm}/terminate`, {
          method: "POST",
        });
        adminView();
      }),
  );
}

// ---------------------------------------------------------------- terminals
const T = { tabs: [], active: null, split: false, seq: 0 };

function ensureDock() {
  let d = $("#termdock");
  if (d) return d;
  d = document.createElement("div");
  d.id = "termdock";
  d.className = "termdock";
  d.innerHTML = `<div class="tbar"><div class="row grow" id="ttabs" style="gap:6px"></div>
    <button class="sm ghost" id="tsplit">Split</button><button class="sm ghost" id="tnew">+ Tab</button><button class="sm" id="tmin">Back to dashboard</button></div>
    <div class="panes" id="tpanes"></div>`;
  document.body.appendChild(d);
  const strip = document.createElement("div");
  strip.className = "tools";
  d.appendChild(strip);
  const active = () => T.tabs.find((t) => t.key === T.active);
  let ctrl = false,
    alt = false;
  const send = (k) => {
    const t = active();
    if (t?.ws?.readyState === 1) t.ws.send(JSON.stringify({ t: "i", d: k }));
    t?.term.focus();
  };
  for (const [label, key] of Object.entries({
    Ctrl: "",
    Alt: "",
    Esc: "\x1b",
    Tab: "\t",
    "←": "\x1b[D",
    "↑": "\x1b[A",
    "↓": "\x1b[B",
    "→": "\x1b[C",
    "A−": "-",
    "A+": "+",
    Full: "full",
    Clear: "clear",
    Copy: "copy",
    Paste: "paste",
  })) {
    const b = document.createElement("button");
    b.textContent = label;
    strip.appendChild(b);
    b.onclick = async () => {
      const t = active()?.term;
      if (!t) return;
      if (!key) {
        if (label === "Ctrl") ctrl = !ctrl;
        else alt = !alt;
        b.classList.toggle("primary");
        t.focus();
      } else if (key === "full")
        document.fullscreenElement
          ? document.exitFullscreen()
          : d.requestFullscreen();
      else if (key === "clear") t.clear();
      else if (key === "copy")
        await navigator.clipboard.writeText(t.getSelection());
      else if (key === "paste") {
        try {
          t.paste(await navigator.clipboard.readText());
        } catch {
          toast("Use your keyboard to paste", "bad");
        }
      } else if (key === "+" || key === "-") {
        t.options.fontSize = Math.max(
          10,
          Math.min(24, t.options.fontSize + (key === "+" ? 1 : -1)),
        );
        safeFit(active());
      } else send(key);
    };
  }
  d.modify = (data) => {
    if (ctrl && data.length === 1)
      data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
    if (alt) data = "\x1b" + data;
    ctrl = alt = false;
    strip
      .querySelectorAll(".primary")
      .forEach((b) => b.classList.remove("primary"));
    return data;
  };

  $("#tmin").onclick = () => {
    d.style.display = "none";
  };
  $("#tsplit").onclick = () => {
    T.split = !T.split;
    layoutPanes();
  };
  $("#tnew").onclick = () => {
    const cur = T.tabs.find((t) => t.key === T.active);
    if (cur) openTerminal(cur.inst);
  };
  window.addEventListener("resize", () =>
    T.tabs.forEach((t) => t.fit && safeFit(t)),
  );
  return d;
}

function safeFit(t) {
  try {
    t.fit.fit();
  } catch (_) {}
}

function layoutPanes() {
  const panes = $("#tpanes");
  panes.classList.toggle("split", T.split && T.tabs.length > 1);
  const idx = T.tabs.findIndex((t) => t.key === T.active);
  const visible = new Set([T.active]);
  if (T.split && T.tabs.length > 1)
    visible.add(T.tabs[(idx + 1) % T.tabs.length].key);
  T.tabs.forEach((t) => {
    t.el.classList.toggle("show", visible.has(t.key));
    t.el.classList.toggle("focus", t.key === T.active);
  });
  $("#ttabs").innerHTML = T.tabs
    .map(
      (t) =>
        `<span class="ttab ${t.key === T.active ? "on" : ""}" data-k="${t.key}">${esc(t.title)} <span class="x" data-x="${t.key}">✕</span></span>`,
    )
    .join("");
  document.querySelectorAll(".ttab").forEach(
    (el) =>
      (el.onclick = (e) => {
        if (e.target.dataset.x) return closeTab(+e.target.dataset.x);
        T.active = +el.dataset.k;
        layoutPanes();
      }),
  );
  requestAnimationFrame(() =>
    T.tabs.forEach((t) => {
      if (t.el.classList.contains("show")) {
        safeFit(t);
        if (t.key === T.active) t.term.focus();
      }
    }),
  );
}

function closeTab(key) {
  const t = T.tabs.find((x) => x.key === key);
  if (!t) return;
  try {
    t.ws.close();
  } catch (_) {}
  t.term.dispose();
  t.el.remove();
  T.tabs = T.tabs.filter((x) => x.key !== key);
  if (T.active === key)
    T.active = T.tabs.length ? T.tabs[T.tabs.length - 1].key : null;
  if (!T.tabs.length) {
    $("#termdock").style.display = "none";
    return;
  }
  layoutPanes();
}

async function openTerminal(inst) {
  try {
    await loadScript("/static/xterm.js");
    await loadScript("/static/addon-fit.js");
  } catch {
    return toast("Terminal failed to load", "bad");
  }

  const dock = ensureDock();
  dock.style.display = "flex";
  const key = ++T.seq;
  const el = document.createElement("div");
  el.className = "pane";
  $("#tpanes").appendChild(el);
  const term = new window.Terminal({
    allowTransparency: true,
    cursorBlink: true,
    fontSize: 14,
    scrollback: 5000,
    allowProposedApi: false,
    fontFamily: 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace',
    theme: {
      background: "#00000000",
      foreground: "#d8e6df",
      cursor: "#3ee0a1",
      selectionBackground: "#2a4a3c",
    },
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(el);
  const tab = {
    key,
    inst,
    term,
    fit,
    el,
    ws: null,
    title: `${inst.name} #${key}`,
  };
  T.tabs.push(tab);
  T.active = key;
  layoutPanes();
  safeFit(tab);
  const connect = (attempt = 0) => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(
      `${proto}://${location.host}/api/instances/${inst.id}/terminal?cols=${term.cols}&rows=${term.rows}`,
    );
    ws.binaryType = "arraybuffer";
    tab.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      term.focus();
    };
    ws.onmessage = (ev) => {
      term.write(
        typeof ev.data === "string" ? ev.data : new Uint8Array(ev.data),
      );
    };
    ws.onclose = (ev) => {
      if (!T.tabs.includes(tab)) return;
      if (!opened && attempt < 1) {
        term.write("\r\n\x1b[90mconnecting…\x1b[0m");
        return setTimeout(() => connect(attempt + 1), 1500);
      }
      term.write(
        "\r\n\x1b[90m[connection closed — press Enter to reconnect]\x1b[0m\r\n",
      );
      const sub = term.onData((d) => {
        if (d === "\r") {
          sub.dispose();
          term.write("\r\n");
          connect(0);
        }
      });
    };
  };
  term.onData((d) => {
    if (tab.ws && tab.ws.readyState === 1)
      tab.ws.send(JSON.stringify({ t: "i", d: dock.modify(d) }));
  });
  term.onResize(({ cols, rows }) => {
    if (tab.ws && tab.ws.readyState === 1)
      tab.ws.send(JSON.stringify({ t: "r", c: cols, r: rows }));
  });
  connect();
}

export {
  S,
  T,
  api,
  toast,
  newView,
  billingView,
  keysView,
  accountView,
  adminView,
  instanceAction,
  openTerminal,
  priceMp,
  inr,
  memLabel,
  cpuLabel,
  layoutPanes,
};
