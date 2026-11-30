#!/usr/bin/env bash
# Deploy the latest code from GitHub:   bash /opt/truthradar/deploy/update.sh
set -euo pipefail
APP_DIR=/opt/truthradar
APP_USER=truthradar

echo "==> Pulling latest code"
sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only
echo "==> Installing dependencies"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund"
sudo cp "$APP_DIR/deploy/truthradar.service" /etc/systemd/system/truthradar.service
sudo systemctl daemon-reload
echo "==> Restarting"
sudo systemctl restart truthradar
for i in $(seq 1 90); do
  if curl -fs http://127.0.0.1:3000/healthz >/dev/null 2>&1; then echo "Updated and healthy."; exit 0; fi
  sleep 2
done
sudo journalctl -u truthradar -n 40 --no-pager
echo "The app did not become healthy after the update. Logs are above." >&2
exit 1
