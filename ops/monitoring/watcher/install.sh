#!/usr/bin/env bash
# Install or update the outside watcher on the OPS server.
#
#   copy ops/monitoring/watcher/* and src/services/platform/alert-mail.js to
#   /tmp/praxis-watcher/ on the ops server, then there:
#   sudo bash /tmp/praxis-watcher/install.sh
#
# Idempotent. Touches only /opt/praxis-ops/monitoring and its own container,
# and reads /opt/praxis-ops/alerts.env without ever printing it.
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST=/opt/praxis-ops/monitoring

install -d -m 755 /opt/praxis-ops "$DEST"
install -d -m 755 -o 1000 -g 1000 "$DEST/state"
install -m 644 "$SRC/watcher.js" "$DEST/watcher.js"
# The branded email layout, the same file the main server uses. Beside the
# watcher in a bundle; in a copy of the repository, three directories up. It
# is installed BEFORE compose starts, or Docker would make a folder of its name.
if [ -f "$SRC/alert-mail.js" ]; then
  install -m 644 "$SRC/alert-mail.js" "$DEST/alert-mail.js"
else
  install -m 644 "$SRC/../../../src/services/platform/alert-mail.js" "$DEST/alert-mail.js"
fi
install -m 644 "$SRC/docker-compose.yml" "$DEST/docker-compose.yml"

# The mail settings are NOT this script's: /opt/praxis-ops/alerts.env is the one
# mail file every ops-server component reads, created once by hand (root, 600).
# Only its mode is checked here; its content is never printed.
if [ -f /opt/praxis-ops/alerts.env ]; then
  chown root:root /opt/praxis-ops/alerts.env
  chmod 600 /opt/praxis-ops/alerts.env
else
  echo "no /opt/praxis-ops/alerts.env: the watcher will watch and log, but not email"
fi
# An earlier version of this script kept its own copy here; the shared file replaces it.
rm -f "$DEST/alerts.env"

cd "$DEST"
docker compose pull --quiet watcher
docker compose up -d --force-recreate watcher
sleep 3
docker compose ps watcher
docker compose logs --tail=5 watcher
