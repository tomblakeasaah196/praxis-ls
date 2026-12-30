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
# The collector both servers run, the two readers it requires (nginx's log and
# the containers' state, #772), and the levels and alert rules both share:
# beside the watcher in a bundle, in their places in a copy of the repository.
# Installed before compose starts, for the same reason as the layout above.
# tests/unit/ops-bundle-requires.test.js fails when a file one of these
# requires is not installed here, mounted and bundled (08/12/2026: the
# collector restarted in a loop on "Cannot find module './edge-log'").
if [ -f "$SRC/host-collector.js" ]; then
  install -m 644 "$SRC/host-collector.js" "$DEST/host-collector.js"
  install -m 644 "$SRC/edge-log.js" "$DEST/edge-log.js"
  install -m 644 "$SRC/container-state.js" "$DEST/container-state.js"
  install -m 644 "$SRC/host-perf.js" "$DEST/host-perf.js"
else
  install -m 644 "$SRC/../../../scripts/ops/host-collector.js" "$DEST/host-collector.js"
  install -m 644 "$SRC/../../../scripts/ops/edge-log.js" "$DEST/edge-log.js"
  install -m 644 "$SRC/../../../scripts/ops/container-state.js" "$DEST/container-state.js"
  install -m 644 "$SRC/../../../src/services/platform/host-perf.js" "$DEST/host-perf.js"
fi
# The collector writes here (root); the watcher and the watch service read it.
install -d -m 755 "$DEST/hoststats"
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

# The download, tried again when Docker drops it: beside this script in a bundle,
# in its place in a copy of the repository.
pull="$SRC/pull-images.sh"
[ -f "$pull" ] || pull="$SRC/../../../ops-server/deploy/pull-images.sh"
cd "$DEST"
bash "$pull" docker-compose.yml watcher host-stats
docker compose up -d --force-recreate watcher host-stats
sleep 3
docker compose ps
docker compose logs --tail=5 watcher host-stats
