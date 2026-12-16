#!/usr/bin/env bash
# NexShell one-command installer for a fresh Ubuntu 22.04/24.04 or Debian 12 host (AMD64 or ARM64).
#
#   sudo ./install.sh --domain nexshell.example.com --admin-email you@example.com
#
# Options:
#   --domain NAME          Public DNS name pointing at this host (required; Caddy gets a TLS cert for it)
#   --admin-email EMAIL    This account becomes admin when it registers; also used for Let's Encrypt (required)
#   --binary PATH          NexShell binary (default: ./bin/nexshell-<arch> next to this script)
#   --ssh-port PORT        Public customer SSH port (default 2222; admin SSH on 22 is never touched)
#   --signup-credit INR    Free credit for new accounts (default 0)
#   --gvisor               Install gVisor (runsc) and run customer containers under it (stronger isolation)
#   --pull "keys"          Images to pre-download (default: "ubuntu-24.04 debian-12 alpine-3.20")
set -euo pipefail

DOMAIN=""; ADMIN_EMAIL=""; BINARY=""; SSH_PORT=2222; SIGNUP_CREDIT=0; GVISOR=0
PULL="ubuntu-24.04 debian-12 alpine-3.20"
HERE="$(cd "$(dirname "$0")" && pwd)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2;;
    --binary) BINARY="$2"; shift 2;;
    --ssh-port) SSH_PORT="$2"; shift 2;;
    --signup-credit) SIGNUP_CREDIT="$2"; shift 2;;
    --gvisor) GVISOR=1; shift;;
    --pull) PULL="$2"; shift 2;;
    *) echo "unknown option $1"; exit 1;;
  esac
done

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root (sudo)"
[[ -n "$DOMAIN" && -n "$ADMIN_EMAIL" ]] || die "--domain and --admin-email are required"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "invalid domain"
[[ "$SSH_PORT" =~ ^[0-9]+$ && "$SSH_PORT" != 22 ]] || die "--ssh-port must be a number other than 22"

# ---------------------------------------------------------------- detection
. /etc/os-release
case "$ID" in ubuntu|debian) ;; *) die "supported: Ubuntu 22.04/24.04, Debian 12 (found $ID)";; esac
case "$(uname -m)" in x86_64) ARCH=amd64;; aarch64) ARCH=arm64;; *) die "unsupported CPU $(uname -m)";; esac
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
CPUS=$(nproc)
DISK_GB=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
CGROUP=$(stat -fc %T /sys/fs/cgroup)
log "Host: $PRETTY_NAME, $ARCH, ${CPUS} vCPU, ${MEM_MB} MB RAM, ${DISK_GB} GB free, cgroup fs: $CGROUP"
[[ "$CGROUP" == "cgroup2fs" ]] || echo "WARNING: cgroups v2 not detected; resource limits still work via v1 but v2 is recommended."
(( DISK_GB >= 8 )) || die "at least 8 GB free disk is required"
[[ -z "$BINARY" ]] && BINARY="$HERE/../bin/nexshell-$ARCH"
[[ -f "$BINARY" ]] || BINARY="$HERE/nexshell-$ARCH"
[[ -f "$BINARY" ]] || die "binary not found (looked for bin/nexshell-$ARCH); use --binary"

# ---------------------------------------------------------------- swap for small hosts
if (( MEM_MB < 2048 )) && ! swapon --show | grep -q .; then
  log "Adding 2 GB swap file (host has < 2 GB RAM; customer containers themselves get no swap)"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -q vm.swappiness=10; echo 'vm.swappiness=10' > /etc/sysctl.d/90-nexshell.conf
fi

# ---------------------------------------------------------------- packages
log "Installing Docker Engine, Caddy and tools (waits for apt locks held by first-boot updates)"
export DEBIAN_FRONTEND=noninteractive
APT="apt-get -o DPkg::Lock::Timeout=600 -y -q"
$APT update
$APT install ca-certificates curl iptables sqlite3 docker.io
if ! command -v caddy >/dev/null; then
  if ! $APT install caddy; then
    $APT install debian-keyring debian-archive-keyring apt-transport-https gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    $APT update && $APT install caddy
  fi
fi

# ---------------------------------------------------------------- docker config
log "Configuring Docker"
mkdir -p /etc/docker
RUNTIME_ENV=""
if (( GVISOR )); then
  log "Installing gVisor (runsc)"
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$ARCH signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" > /etc/apt/sources.list.d/gvisor.list
  $APT update && $APT install runsc
  RUNTIME_ENV="DOCKER_RUNTIME=runsc"
fi
cat > /etc/docker/daemon.json <<JSON
{
  "log-driver": "local",
  "log-opts": { "max-size": "5m", "max-file": "2" },
  "live-restore": true,
  "userland-proxy": false,
  "icc": false,
  "default-address-pools": [ { "base": "172.30.0.0/16", "size": 24 } ]$( (( GVISOR )) && printf ',\n  "runtimes": { "runsc": { "path": "/usr/bin/runsc" } }' )
}
JSON
systemctl enable docker >/dev/null 2>&1
systemctl restart docker

# ---------------------------------------------------------------- user, dirs, env
log "Creating service account and directories"
id nexshell >/dev/null 2>&1 || useradd --system --home /var/lib/nexshell --shell /usr/sbin/nologin nexshell
usermod -aG docker nexshell
install -d -o nexshell -g nexshell -m 0750 /var/lib/nexshell
install -d -o root -g nexshell -m 0750 /etc/nexshell
install -d -o root -g root -m 0700 /var/backups/nexshell
install -m 0755 "$BINARY" /usr/local/bin/nexshell

RESERVE=$(( MEM_MB * 15 / 100 )); (( RESERVE < 450 )) && RESERVE=450
ENVF=/etc/nexshell/nexshell.env
if [[ ! -f $ENVF ]]; then
  cat > $ENVF <<ENV
# NexShell configuration. Restart after editing: sudo systemctl restart nexshell
PUBLIC_URL=https://$DOMAIN
LISTEN=127.0.0.1:8080
SSH_LISTEN=0.0.0.0:$SSH_PORT
SSH_PUBLIC_HOST=$DOMAIN
SSH_PUBLIC_PORT=$SSH_PORT
DATA_DIR=/var/lib/nexshell
ADMIN_EMAIL=$ADMIN_EMAIL
SIGNUP_CREDIT_INR=$SIGNUP_CREDIT
HOST_RESERVE_MB=$RESERVE
CPU_OVERCOMMIT=1.0
MAX_ACTIVE_TERMINALS=20
MAX_TERMINALS_PER_USER=3
MAX_INSTANCES_PER_USER=3
MAX_CONCURRENT_API_REQUESTS=32
TERMINAL_IDLE_TIMEOUT=900
WORKER_THREADS=2
# Prices in paise per hour
PRICE_VCPU_HOUR_PAISE=100
PRICE_GB_RAM_HOUR_PAISE=50
PRICE_GB_DISK_HOUR_PAISE=1
PRICE_PLATFORM_HOUR_PAISE=5
# Hard per-instance disk quotas need Docker on XFS with pquota; leave 0 otherwise
STORAGE_QUOTA=0
$RUNTIME_ENV
# Payments (leave empty to disable). Webhook URLs:
#   https://$DOMAIN/webhooks/razorpay   https://$DOMAIN/webhooks/stripe
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
ENV
  chown root:nexshell $ENVF; chmod 0640 $ENVF
else
  log "Keeping existing $ENVF (updating domain, admin email and SSH port only)"
  sed -i -e "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$DOMAIN#" -e "s#^SSH_PUBLIC_HOST=.*#SSH_PUBLIC_HOST=$DOMAIN#" \
         -e "s#^ADMIN_EMAIL=.*#ADMIN_EMAIL=$ADMIN_EMAIL#" -e "s#^SSH_LISTEN=.*#SSH_LISTEN=0.0.0.0:$SSH_PORT#" \
         -e "s#^SSH_PUBLIC_PORT=.*#SSH_PUBLIC_PORT=$SSH_PORT#" $ENVF
fi

# ---------------------------------------------------------------- firewall for customer networks
log "Installing customer network firewall"
cat > /usr/local/sbin/nexshell-firewall.sh <<'FW'
#!/bin/sh
# Customer bridges are named nxbr<user-id>. They may reach the internet, nothing else.
set -e
iptables -N NEXSHELL-IN 2>/dev/null || iptables -F NEXSHELL-IN
iptables -C INPUT -j NEXSHELL-IN 2>/dev/null || iptables -I INPUT 1 -j NEXSHELL-IN
iptables -A NEXSHELL-IN -i nxbr+ -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A NEXSHELL-IN -i nxbr+ -j DROP                       # host services (sshd, API, Docker) unreachable
iptables -N DOCKER-USER 2>/dev/null || true
iptables -N NEXSHELL-FWD 2>/dev/null || iptables -F NEXSHELL-FWD
iptables -C DOCKER-USER -j NEXSHELL-FWD 2>/dev/null || iptables -I DOCKER-USER 1 -j NEXSHELL-FWD
for net in 169.254.0.0/16 168.63.129.16/32 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10; do
  iptables -A NEXSHELL-FWD -i nxbr+ -d "$net" -j DROP          # cloud metadata, Azure wireserver, VNet, other tenants
done
iptables -A NEXSHELL-FWD -i nxbr+ -p tcp --dport 25 -j DROP     # no outbound SMTP spam
iptables -A NEXSHELL-FWD -j RETURN
FW
chmod 0755 /usr/local/sbin/nexshell-firewall.sh
/usr/local/sbin/nexshell-firewall.sh

# ---------------------------------------------------------------- systemd
log "Installing systemd units"
install -m 0644 "$HERE/nexshell.service" /etc/systemd/system/nexshell.service
cat > /etc/systemd/system/nexshell-backup.service <<'UNIT'
[Unit]
Description=NexShell database backup
[Service]
Type=oneshot
ExecStart=/bin/sh -c 'sqlite3 /var/lib/nexshell/nexshell.db ".backup /var/backups/nexshell/nexshell-$(date +%%Y%%m%%d-%%H%%M).db" && sqlite3 /var/lib/nexshell/nexshell.db "PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null && ls -1t /var/backups/nexshell/nexshell-*.db | tail -n +15 | xargs -r rm -f'
UNIT
cat > /etc/systemd/system/nexshell-backup.timer <<'UNIT'
[Unit]
Description=Back up the NexShell database every 6 hours
[Timer]
OnCalendar=*-*-* 00/6:17:00
Persistent=true
[Install]
WantedBy=timers.target
UNIT

# ---------------------------------------------------------------- caddy
log "Configuring Caddy (HTTPS for $DOMAIN)"
cat > /etc/caddy/Caddyfile <<CADDY
{
	email $ADMIN_EMAIL
}

$DOMAIN {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:8080
}
CADDY

systemctl daemon-reload
systemctl enable --now nexshell nexshell-backup.timer >/dev/null 2>&1
systemctl restart nexshell
systemctl enable caddy >/dev/null 2>&1
systemctl reload caddy 2>/dev/null || systemctl restart caddy

# ---------------------------------------------------------------- images
log "Pre-downloading base images: $PULL"
for key in $PULL; do
  case "$key" in
    ubuntu-24.04) ref=docker.io/library/ubuntu:24.04;; ubuntu-22.04) ref=docker.io/library/ubuntu:22.04;;
    debian-12) ref=docker.io/library/debian:12;; alpine-3.20) ref=docker.io/library/alpine:3.20;;
    fedora-41) ref=docker.io/library/fedora:41;; rocky-9) ref=docker.io/library/rockylinux:9;;
    *) continue;;
  esac
  docker pull -q "$ref" || echo "WARNING: could not pull $ref (it will be pulled on first use)"
done

# ---------------------------------------------------------------- health
sleep 2
if curl -fsS http://127.0.0.1:8080/healthz >/dev/null; then log "NexShell is healthy"; else
  echo "NexShell did not answer its health check. Inspect: journalctl -u nexshell -n 50"; exit 1; fi

cat <<DONE

  NexShell is installed.

  Website        https://$DOMAIN            (TLS certificate is issued on first visit; allow ~30 s)
  Customer SSH   ssh userNNNN@$DOMAIN -p $SSH_PORT
  Admin          register at https://$DOMAIN/app#register with $ADMIN_EMAIL
  Config         $ENVF  (payments, prices, limits)
  Logs           journalctl -u nexshell -f
  Backups        /var/backups/nexshell (every 6 h, 14 kept)

DONE
