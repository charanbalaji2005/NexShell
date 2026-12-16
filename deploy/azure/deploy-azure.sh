#!/usr/bin/env bash
# Creates every Azure resource NexShell needs and installs it, in about 10 minutes.
# Run it in Azure Cloud Shell (Bash) from the unpacked release folder:
#
#   ADMIN_EMAIL=you@example.com ./deploy/azure/deploy-azure.sh
#
# Resources created (all in one resource group, so deleting the group removes everything):
#   resource group, virtual network + subnet, network security group (22, 80, 443, 2222),
#   static Standard public IP with a DNS name (<label>.<region>.cloudapp.azure.com),
#   network interface, Ubuntu 24.04 VM with a 64 GB Standard SSD, and (if your subscription
#   allows it) a monthly cost budget with an email alert.
#
# Settings (environment variables):
#   ADMIN_EMAIL     required. Becomes the NexShell admin and receives TLS / budget emails.
#   LOCATION        default centralindia
#   RG              default nexshell-rg
#   VM_SIZE         default Standard_B2s (2 vCPU, 4 GB). Standard_B1s (1 vCPU, 1 GB) works for testing.
#                   ARM64 sizes (e.g. Standard_B2pts_v2, Standard_D2ps_v5) are detected automatically.
#   DNS_LABEL       default nexshell-<random>; must be unique within the region
#   ADMIN_SSH_SOURCE  CIDR allowed to reach admin SSH on port 22 (default: this shell's public IP)
#   CUSTOMER_SSH_PORT default 2222
#   BUDGET_INR      default 3000 (monthly; set 0 to skip)
#   SIGNUP_CREDIT   free credit (INR) for new accounts, default 0
set -euo pipefail

: "${ADMIN_EMAIL:?Set ADMIN_EMAIL, e.g. ADMIN_EMAIL=you@example.com $0}"
LOCATION="${LOCATION:-centralindia}"
RG="${RG:-nexshell-rg}"
VM_NAME="${VM_NAME:-nexshell-host}"
VM_SIZE="${VM_SIZE:-Standard_B2s}"
DNS_LABEL="${DNS_LABEL:-nexshell-$(tr -dc a-z0-9 </dev/urandom | head -c 6)}"
CUSTOMER_SSH_PORT="${CUSTOMER_SSH_PORT:-2222}"
BUDGET_INR="${BUDGET_INR:-3000}"
SIGNUP_CREDIT="${SIGNUP_CREDIT:-0}"
ADMIN_USER=azureuser
HERE="$(cd "$(dirname "$0")/../.." && pwd)"

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

command -v az >/dev/null || die "Azure CLI not found. Run this in Azure Cloud Shell (shell.azure.com) or install az."
az account show >/dev/null 2>&1 || die "Not signed in. Run: az login"
SUB=$(az account show --query name -o tsv)
log "Subscription: $SUB"

# ARM64 sizes contain a 'p' feature letter after the core count (e.g. D2ps_v5, B2pts_v2).
if [[ "$VM_SIZE" =~ ^Standard_[A-Z]+[0-9]+[a-z]*p[a-z]*_v[0-9]+$ ]]; then
  ARCH=arm64; IMAGE="Canonical:ubuntu-24_04-lts:server-arm64:latest"
else
  ARCH=amd64; IMAGE="Canonical:ubuntu-24_04-lts:server:latest"
fi
BIN="$HERE/bin/nexshell-$ARCH"
[[ -f "$BIN" ]] || die "missing $BIN. Run this from the unpacked release folder. ARM64 binaries come from the GitHub Actions release workflow (.github/workflows/release.yml); copy one to bin/nexshell-arm64, or use an AMD64 VM_SIZE."

if [[ -z "${ADMIN_SSH_SOURCE:-}" ]]; then
  MYIP=$(curl -fsS --max-time 5 https://api.ipify.org || true)
  ADMIN_SSH_SOURCE="${MYIP:+$MYIP/32}"
  ADMIN_SSH_SOURCE="${ADMIN_SSH_SOURCE:-*}"
fi

log "Region $LOCATION · VM $VM_SIZE ($ARCH) · DNS label $DNS_LABEL · admin SSH from $ADMIN_SSH_SOURCE"

log "1/8 Resource group"
az group create -n "$RG" -l "$LOCATION" -o none

log "2/8 Virtual network"
az network vnet create -g "$RG" -n nexshell-vnet --address-prefix 10.20.0.0/16 \
  --subnet-name hosts --subnet-prefix 10.20.1.0/24 -o none

log "3/8 Network security group"
az network nsg create -g "$RG" -n nexshell-nsg -o none
az network nsg rule create -g "$RG" --nsg-name nexshell-nsg -n admin-ssh --priority 100 \
  --access Allow --protocol Tcp --direction Inbound --source-address-prefixes "$ADMIN_SSH_SOURCE" --destination-port-ranges 22 -o none
az network nsg rule create -g "$RG" --nsg-name nexshell-nsg -n web --priority 110 \
  --access Allow --protocol Tcp --direction Inbound --source-address-prefixes Internet --destination-port-ranges 80 443 -o none
az network nsg rule create -g "$RG" --nsg-name nexshell-nsg -n customer-ssh --priority 120 \
  --access Allow --protocol Tcp --direction Inbound --source-address-prefixes Internet --destination-port-ranges "$CUSTOMER_SSH_PORT" -o none

log "4/8 Static public IP with DNS name"
az network public-ip create -g "$RG" -n nexshell-ip --sku Standard --allocation-method Static \
  --dns-name "$DNS_LABEL" -o none
FQDN=$(az network public-ip show -g "$RG" -n nexshell-ip --query dnsSettings.fqdn -o tsv)
IP=$(az network public-ip show -g "$RG" -n nexshell-ip --query ipAddress -o tsv)

log "5/8 Network interface"
az network nic create -g "$RG" -n nexshell-nic --vnet-name nexshell-vnet --subnet hosts \
  --network-security-group nexshell-nsg --public-ip-address nexshell-ip -o none

log "6/8 Virtual machine (Ubuntu 24.04, 64 GB Standard SSD) — about 2 minutes"
az vm create -g "$RG" -n "$VM_NAME" --nics nexshell-nic --image "$IMAGE" --size "$VM_SIZE" \
  --admin-username "$ADMIN_USER" --generate-ssh-keys --os-disk-size-gb 64 --storage-sku StandardSSD_LRS \
  --os-disk-delete-option Delete --nic-delete-option Delete -o none

if [[ "$BUDGET_INR" != "0" ]]; then
  log "7/8 Monthly budget alert (₹$BUDGET_INR)"
  START=$(date -u +%Y-%m-01); END=$(date -u -d "$START +2 years" +%Y-%m-01)
  az consumption budget create -g "$RG" --budget-name nexshell-monthly --amount "$BUDGET_INR" \
    --category cost --time-grain monthly --start-date "$START" --end-date "$END" -o none 2>/dev/null \
    && echo "    budget created (configure alert recipients in Cost Management > Budgets)" \
    || echo "    budget could not be created on this subscription type; set one in Cost Management > Budgets"
else
  log "7/8 Budget skipped"
fi

log "8/8 Installing NexShell on $FQDN"
SSHO=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
for i in $(seq 1 30); do ssh "${SSHO[@]}" "$ADMIN_USER@$IP" true 2>/dev/null && break; sleep 5; done
ssh "${SSHO[@]}" "$ADMIN_USER@$IP" "mkdir -p ~/nexshell/bin ~/nexshell/deploy"
scp "${SSHO[@]}" -q "$BIN" "$ADMIN_USER@$IP:nexshell/bin/"
scp "${SSHO[@]}" -q "$HERE/deploy/install.sh" "$HERE/deploy/nexshell.service" "$ADMIN_USER@$IP:nexshell/deploy/"
ssh "${SSHO[@]}" "$ADMIN_USER@$IP" "sudo cloud-init status --wait >/dev/null 2>&1 || true; \
  sudo bash ~/nexshell/deploy/install.sh --domain '$FQDN' --admin-email '$ADMIN_EMAIL' \
  --ssh-port '$CUSTOMER_SSH_PORT' --signup-credit '$SIGNUP_CREDIT'"

cat <<DONE

  ✅ NexShell is live on Azure

  Website       https://$FQDN
  Admin         register at https://$FQDN/app#register using $ADMIN_EMAIL
  Customer SSH  ssh userNNNN@$FQDN -p $CUSTOMER_SSH_PORT
  Admin SSH     ssh $ADMIN_USER@$IP
  Config        sudo nano /etc/nexshell/nexshell.env   (then: sudo systemctl restart nexshell)

  Own domain    point a CNAME at $FQDN, then on the VM run:
                sudo bash ~/nexshell/deploy/install.sh --domain your.domain --admin-email $ADMIN_EMAIL
  Admin SSH is allowed only from $ADMIN_SSH_SOURCE. If your IP changes, update the
  'admin-ssh' rule of nexshell-nsg in the Azure portal.
  To remove everything:  az group delete -n $RG --yes

DONE
