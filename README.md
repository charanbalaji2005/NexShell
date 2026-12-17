# NexShell

Shared-host Linux cloud marketplace. One Azure VM runs many isolated customer Linux environments
(containers with dedicated RAM, CPU quota and a persistent disk). Customers get a browser terminal
and a real SSH login, and pay per second from a prepaid wallet (Razorpay UPI/cards or Stripe).

Everything is a single Rust binary (Axum + Tokio + Russh + SQLite) with the web UI embedded.
It idles at about 40–60 MB RAM, so the control plane fits a 1 GB / 1 vCPU VM.

```
Browser ──HTTPS──► Caddy :443 ──► nexshell :8080 (localhost) ──► Docker Engine API ──► nx-<id> containers
SSH client ─────────────────────► nexshell SSH gateway :2222 ────┘   (per-user bridge nxbr<uid>, volume nx-vol-<id>)
```

## Deploy to Azure (about 10 minutes)

1. Open **Azure Cloud Shell** (shell.azure.com, choose **Bash**).
2. Upload `nexshell-release.tar.gz` (Cloud Shell toolbar → Upload), then:

```bash
tar xzf nexshell-release.tar.gz && cd nexshell-release
ADMIN_EMAIL=you@example.com ./deploy/azure/deploy-azure.sh
```

This creates a resource group, VNet, NSG (22 from your IP only, 80/443, 2222), a static public IP
with a DNS name, and an Ubuntu 24.04 VM (Standard_B2s by default). It also sets up a monthly budget
alert, then installs NexShell with HTTPS. At the end it prints your URL, e.g.
`https://nexshell-ab12cd.centralindia.cloudapp.azure.com`.

Options: `LOCATION=southindia`, `VM_SIZE=Standard_B1s` (1 GB test box), `VM_SIZE=Standard_B2pts_v2`
(ARM64), `DNS_LABEL=myname`, `BUDGET_INR=2000`, `SIGNUP_CREDIT=20`.

**Already have an Ubuntu VM?** Open ports 80, 443 and 2222 in its NSG, copy the release folder to it, and run:

```bash
sudo bash deploy/install.sh --domain <vm-dns-name-or-your-domain> --admin-email you@example.com
```

### First steps after install
1. Configure a Google web OAuth client with the exact redirect URI `https://<domain>/api/auth/google/callback`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `/etc/nexshell/nexshell.env` and restart NexShell. Keep the secret out of source control.
2. Sign in with Google at `https://<domain>/app#login`. Only the configured admin email receives owner access. For a fresh install, restart NexShell once after creating the owner account so the service loads its ID. The owner bypasses wallet charges and per-user limits. Host and global terminal limits still apply.
3. **Admin → Users → Credit** to give customers test credit (or configure payments below).
4. **Deploy**, then pick a distro and size. You'll get `ssh user1001@<domain> -p 2222` and a one-time password.
5. **Admin → Linux images** to pre-download more distros (Ubuntu 24.04, Debian 12 and Alpine are pre-pulled).

### Payments
Edit `/etc/nexshell/nexshell.env`, then run `sudo systemctl restart nexshell`.
- Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. Add a webhook at
  `https://<domain>/webhooks/razorpay` for `payment.captured` and `order.paid`.
- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Add a webhook at `https://<domain>/webhooks/stripe`
  for `checkout.session.completed`.

Credit is only added after server-side signature verification and exactly once per payment
(idempotent; replayed webhooks are ignored). Check Razorpay's and Stripe's terms for reselling
compute before you take real money. Check Azure's terms too.

## What's implemented

| Area | Details |
|---|---|
| Accounts | Email + password (Argon2id), HttpOnly session cookies, CSRF header check, login/sign-up rate limits, password change, admin role via `ADMIN_EMAIL`, audit log |
| Instances | 12 distros (Ubuntu 24.04/22.04, Debian 12, Alpine, Fedora, CentOS Stream 9, Rocky 9, Alma 9, Oracle Linux 9, openSUSE Leap, Arch (amd64 only), NixOS); images pulled once and shared |
| Resources | 0.25–2 vCPU (CFS quota), 128 MB–4 GB RAM (hard limit, no swap), 512 PIDs, nofile 8192; per-distro minimum RAM |
| Admission | RAM is never oversold: host total − reserve − committed; CPU commit ≤ cores × `CPU_OVERCOMMIT`; live MemAvailable check; per-user instance limit |
| Isolation | All caps dropped except a minimal set, `no-new-privileges`, tini init, per-user bridge network, firewall blocks host, VNet, Azure metadata (169.254.169.254) and wireserver (168.63.129.16), private ranges and SMTP; optional gVisor (`--gvisor`) |
| Storage | Persistent `/root` volume per instance, kept while stopped, deleted on terminate |
| Browser terminal | xterm.js over WebSocket into a real PTY (docker exec), tabs, split view, resize, reconnect, idle timeout, Origin check, backpressure |
| SSH gateway | `ssh userNNNN@host -p 2222`; password (Argon2id, shown once, resettable) or your public keys; PTY, exec, stdin piping, exit codes, SFTP when `sftp-server` is installed in the instance; port/agent/X11 forwarding refused; brute-force limiting |
| Billing | Append-only ledger (DB triggers block UPDATE/DELETE), integer milli-paise, per-second metering every minute, 1-hour credit required to create/start, auto-stop at zero balance (data kept), disk-only rate when stopped, balance/ledger integrity check |
| Payments | Razorpay Orders + Checkout (UPI/cards/netbanking) + webhook; Stripe Checkout + webhook (signature + 5 min tolerance) |
| Admin | Host RAM/CPU/disk/load, control-plane RSS, capacity bars, GPU detection (nvidia-smi), image pre-pull, users (credit/debit, disable), all instances (stop/terminate), audit log |
| Ops | systemd hardening + memory cap, Caddy auto-HTTPS, 6-hourly SQLite backups (14 kept), graceful shutdown with final metering, crash recovery for half-provisioned instances, container reconciliation |

## Tested
Tested end to end against a real Docker engine: register/login, CSRF rejection, instance create, SSH password
login, wrong-password rejection, SSH key login, unknown-key rejection, exec with exit code and stderr,
stdin piping, interactive PTY with correct size, port-forward refusal, browser WebSocket terminal with
resize, cross-origin WebSocket rejection, stop → SSH refused → start → files persisted, per-second
ledger entries, instance limit, distro minimum RAM, RAM admission refusal, terminate removing the container
and volume, Razorpay checkout signature (forged rejected, valid credited once, replay ignored), Razorpay
and Stripe webhooks (bad signature / stale timestamp rejected, redelivery idempotent), ledger immutability,
balance/ledger consistency, and the firewall blocking container → host traffic.

## Known limitations (be honest with customers)
- Environments are **Linux containers**, not VMs. They share the host kernel. For untrusted public
  customers, install with `--gvisor` (installer support is included but was not tested in this build environment).
- `free`/`top` inside an instance show host memory. The cgroup limit is still enforced (OOM at the limit).
- The disk size is billed but not hard-enforced unless Docker runs on XFS with `pquota` (`STORAGE_QUOTA=1`).
- No GPU/CUDA allocation yet. GPUs are detected and shown, but instances are CPU-only. A GPU host needs
  NVIDIA drivers + NVIDIA Container Toolkit plus a `DeviceRequests` option in `runtime.rs`.
- No 2FA, email verification, invoices/refund UI, public app URLs/custom domains, port exposure,
  per-instance CPU/RAM metrics or logs, or standalone volumes yet. The console says so where these would appear. Docker-in-Docker and Kubernetes clusters are deliberately not offered.
- The Docker socket gives the `nexshell` service root-equivalent power on the host. Keep the VM
  dedicated to NexShell.
- Capacity on a 1 GB host is about 2 small (256 MB) instances. Use Standard_B2s (4 GB) or larger for real use.
- The release includes the AMD64 binary only (ARM64 build via `.github/workflows/release.yml`).
- Measured in the build environment: 6.7 MB binary, 27 MB RSS idle, ~48 MB RSS with active terminals. Not yet benchmarked on a 1 GB Azure VM; run `scripts/benchmark.sh` after deploy.

- VS Code Remote SSH does not work, because it needs TCP forwarding and the gateway refuses it.

## Frontend
The console is a static React app (Vite, TypeScript, Tailwind CSS, Radix, TanStack Query, xterm.js, React Flow) in
`frontend/`. `npm run build` writes it to `web/`, and `build.rs` embeds `web/` in the Rust binary. Node.js is only
needed to change the UI. Commit `web/` so that `cargo build` works without it.

```bash
cd frontend
npm ci
npm run dev      # http://localhost:5173/static/app.html, proxies /api to localhost:8080
npm run build    # type-checks, then writes ../web. Rebuild the Rust binary afterwards.
```
`npm run e2e` deploys, uses and deletes a real container, and checks every page for accessibility problems. Use a test
server and account. It needs `NX_URL` and `NX_SESSION` (see the top of `frontend/tests/e2e.mjs`) and a browser from
`npx playwright-core install chromium-headless-shell`.

## Build from source
```bash
cargo build --release                  # needs Rust 1.80+
# cross builds (as used for the release):
cargo zigbuild --release --target x86_64-unknown-linux-gnu.2.31
cargo zigbuild --release --target aarch64-unknown-linux-gnu.2.31
```
Local dev: `DATA_DIR=./data PUBLIC_URL=http://localhost:8080 ADMIN_EMAIL=you@x.com cargo run` (needs Docker).
