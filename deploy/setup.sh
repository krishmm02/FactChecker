#!/usr/bin/env bash
# One-time server setup for TruthRadar on Ubuntu 22.04/24.04 (Oracle Cloud Always Free, ARM or x86).
#   bash setup.sh <your-domain> [git-repo-url]
#   e.g. bash setup.sh truthradar.duckdns.org
# Safe to re-run: it updates what's already installed.
set -euo pipefail

DOMAIN="${1:?Usage: bash setup.sh <your-domain>   (e.g. truthradar.duckdns.org)}"
REPO="${2:-https://github.com/krishmm02/FactChecker.git}"
APP_DIR=/opt/truthradar
APP_USER=truthradar
ENV_FILE=/etc/truthradar.env
export DEBIAN_FRONTEND=noninteractive

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || fail "Run this as the normal 'ubuntu' user (it uses sudo where needed), not as root."
sudo -n true 2>/dev/null || sudo -v   # cloud images have passwordless sudo; otherwise ask once

step "1/9  System packages"
sudo apt-get update -y
sudo -E apt-get upgrade -y
sudo -E apt-get install -y git curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent redis-server

step "2/9  Swap (only on small machines)"
mem_mb=$(free -m | awk '/^Mem:/{print $2}')
if [ "$mem_mb" -lt 3000 ] && ! swapon --show | grep -q .; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo "Added 4 GB swap (machine has ${mem_mb} MB RAM)."
else
  echo "Not needed (${mem_mb} MB RAM)."
fi

step "3/9  Redis cache (local only)"
# Listens on localhost only; evicts the least-used entries when full. A quarter of RAM (max 1 GB; 128 MB on small VMs).
redis_mb=$(( mem_mb / 4 )); [ "$redis_mb" -gt 1024 ] && redis_mb=1024; [ "$mem_mb" -lt 3000 ] && redis_mb=128   # small Micro VM: keep RAM for the AI models
printf 'bind 127.0.0.1 -::1\nprotected-mode yes\nmaxmemory %smb\nmaxmemory-policy allkeys-lru\n' "$redis_mb" | sudo tee /etc/redis/truthradar.conf >/dev/null
grep -q 'truthradar.conf' /etc/redis/redis.conf || echo 'include /etc/redis/truthradar.conf' | sudo tee -a /etc/redis/redis.conf >/dev/null
sudo systemctl enable redis-server >/dev/null 2>&1
sudo systemctl restart redis-server
redis-cli ping | grep -q PONG || fail "Redis did not start: sudo journalctl -u redis-server -n 30"
echo "Redis running (max ${redis_mb} MB)."

step "4/9  Node.js 24"
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=22)?0:1)'; }
if ! node_ok; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo -E apt-get install -y nodejs
fi
node_ok || fail "Node.js >= 22.22 is required but $(node -v 2>/dev/null || echo none) is installed."
echo "Node $(node -v)"

step "5/9  App code"
id -u "$APP_USER" >/dev/null 2>&1 || sudo useradd --system --home-dir /var/lib/truthradar --create-home --shell /usr/sbin/nologin "$APP_USER"
if [ -d "$APP_DIR/.git" ]; then
  sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only
else
  sudo git clone "$REPO" "$APP_DIR"
fi
sudo mkdir -p "$APP_DIR/.cache"
sudo chown -R "$APP_USER:$APP_USER" "$APP_DIR"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund"

step "6/9  Settings ($ENV_FILE)"
if [ ! -f "$ENV_FILE" ]; then
  cpus=$(nproc); conc=$(( cpus > 1 ? cpus - 1 : 1 )); [ "$conc" -gt 4 ] && conc=4
  sudo tee "$ENV_FILE" >/dev/null <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
MODEL_CACHE=$APP_DIR/.cache
# Shared cache (repeated/paraphrased claims answer instantly). Remove this line to use an in-memory cache.
REDIS_URL=redis://127.0.0.1:6379
# Checks that run at once (others wait in a queue), queue size, and checks per visitor per hour
MAX_CONCURRENT=$conc
MAX_QUEUE=20
PER_IP_HOUR=15
# Optional keys (all free). Edit with: sudo nano $ENV_FILE   then: sudo systemctl restart truthradar
GOOGLE_FACTCHECK_API_KEY=
GEMINI_API_KEY=
BSKY_HANDLE=
BSKY_APP_PASSWORD=
EOF
  echo "Created $ENV_FILE (MAX_CONCURRENT=$conc for $cpus CPUs)."
else
  echo "Keeping existing $ENV_FILE."
  sudo grep -q '^REDIS_URL=' "$ENV_FILE" || { echo 'REDIS_URL=redis://127.0.0.1:6379' | sudo tee -a "$ENV_FILE" >/dev/null; echo "Added REDIS_URL."; }
fi
sudo chown root:"$APP_USER" "$ENV_FILE"
sudo chmod 640 "$ENV_FILE"

step "7/9  Download the AI models (~110 MB, once)"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && MODEL_CACHE='$APP_DIR/.cache' node -e \"Promise.all([import('./src/semantic.js').then(m=>m.warmupEmbeddings()),import('./src/nli.js').then(m=>m.warmupNLI())]).then(()=>process.exit(0))\""

step "8/9  Background service"
sudo cp "$APP_DIR/deploy/truthradar.service" /etc/systemd/system/truthradar.service
sudo systemctl daemon-reload
sudo systemctl enable truthradar >/dev/null 2>&1
sudo systemctl restart truthradar
for i in $(seq 1 90); do
  curl -fs http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break
  [ "$i" -eq 90 ] && { sudo journalctl -u truthradar -n 40 --no-pager; fail "The app did not become healthy. Logs are above."; }
  sleep 2
done
if curl -fs http://127.0.0.1:3000/healthz | grep -q '"connected":true'; then echo "App is running and healthy (Redis cache connected)."; else echo "App is running and healthy (warning: Redis not connected, using an in-memory cache)."; fi

step "9/9  HTTPS web server (Caddy) and firewall"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y
  sudo -E apt-get install -y caddy
fi
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
$DOMAIN {
	# compress pages, but never the live progress stream of a check
	@notstream not path /api/check
	encode @notstream zstd gzip

	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}

	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
}
EOF
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
sudo systemctl enable caddy >/dev/null 2>&1
sudo systemctl reload caddy 2>/dev/null || sudo systemctl restart caddy

# Oracle's Ubuntu images block everything except SSH in iptables; open the web ports.
for port in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null ||
    sudo iptables -I INPUT 1 -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT
done
sudo netfilter-persistent save >/dev/null

step "Done"
echo "Checking https://$DOMAIN (the HTTPS certificate can take up to a minute the first time)…"
for i in $(seq 1 12); do
  if curl -fs --max-time 10 "https://$DOMAIN/healthz" >/dev/null 2>&1; then
    printf '\n\033[1;32mTruthRadar is live at https://%s\033[0m\n' "$DOMAIN"; exit 0
  fi
  sleep 5
done
cat <<EOF

The app is running on the server, but https://$DOMAIN isn't reachable from here yet. Check:
  1. Your domain points to this server's public IP:  getent hosts $DOMAIN
  2. Oracle Console: the VCN security list allows TCP 80 and 443 from 0.0.0.0/0 (see DEPLOY.md, step 3).
  3. Caddy's log:  sudo journalctl -u caddy -n 50 --no-pager
EOF
