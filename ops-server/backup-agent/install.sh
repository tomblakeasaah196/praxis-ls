#!/usr/bin/env bash
# Install or update the backup agent on the ops server
# (doc/OPS_PLATFORM_PLAN.md, PR 1). Run from a copy of this directory:
#
#   bash install.sh
#
# Idempotent. It never touches the key, the Drive settings or the data it
# already holds; it only (re)builds and restarts the two containers.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${ROOT:-/opt/praxis-ops/backups}"

sudo mkdir -p "$ROOT/bin" "$ROOT/data" "$ROOT/state" "$ROOT/secrets"
sudo cp "$HERE/agent.js" "$HERE/mail.js" "$HERE/Dockerfile" "$ROOT/bin/"
# The ladder rules travel with the agent so both servers apply the same ones.
if [ -f "$HERE/backup-ladder.js" ]; then
  sudo cp "$HERE/backup-ladder.js" "$ROOT/bin/"
else
  sudo cp "$HERE/../../src/services/platform/backup-ladder.js" "$ROOT/bin/"
fi
# So does the branded email layout, so both servers send the same-looking mail.
if [ -f "$HERE/alert-mail.js" ]; then
  sudo cp "$HERE/alert-mail.js" "$ROOT/bin/"
else
  sudo cp "$HERE/../../src/services/platform/alert-mail.js" "$ROOT/bin/"
fi
sudo cp "$HERE/docker-compose.yml" "$ROOT/"
sudo chown -R root:root "$ROOT"
sudo chmod 700 "$ROOT/secrets"
# data/ and state/ are readable by the watch service's group (2470, see
# ops-server/edge/docker-compose.yml) and nobody else: the sets are encrypted,
# and the restore test's working folder and key file stay root-only.
sudo chgrp 2470 "$ROOT/data" "$ROOT/state"
sudo chmod 750 "$ROOT/data" "$ROOT/state"

# A password for the scratch database, made once and kept.
if ! sudo test -f "$ROOT/secrets/scratch.env"; then
  pw="$(openssl rand -hex 24)"
  printf 'POSTGRES_PASSWORD=%s\nSCRATCH_PASSWORD=%s\n' "$pw" "$pw" | sudo tee "$ROOT/secrets/scratch.env" >/dev/null
  sudo chmod 600 "$ROOT/secrets/scratch.env"
fi

if ! sudo test -f "$ROOT/secrets/backup.key"; then
  echo "!! No backup key yet. Put it at $ROOT/secrets/backup.key (owner root, mode 600)."
  echo "   The agent starts and waits; it does nothing without the key."
fi
if ! sudo test -f "$ROOT/secrets/rclone.conf"; then
  echo "   Google Drive is not set up yet ($ROOT/secrets/rclone.conf). See README.md."
fi

# Mail comes from the one shared file; the agent sends nothing until it exists
# and SMTP_PASS in it is filled in.
if ! sudo test -f "$ROOT/../alerts.env"; then
  echo "   No /opt/praxis-ops/alerts.env yet: the ops server will not email until it exists."
  sudo touch "$ROOT/../alerts.env" && sudo chmod 600 "$ROOT/../alerts.env"
fi

cd "$ROOT"
sudo docker compose up -d --build
sudo docker compose ps
