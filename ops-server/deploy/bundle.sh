#!/usr/bin/env bash
# Assemble everything the ops server runs into one archive
# (doc/OPS_ADMIN_CONSOLE.md). Used by .github/workflows/deploy-ops.yaml, and
# by hand for a deploy from a PC:
#
#   bash ops-server/deploy/bundle.sh out.tgz        # builds the console first
#   SKIP_CONSOLE_BUILD=1 bash ops-server/deploy/bundle.sh out.tgz
#
# The console is built here, not on the server: its files are the same on any
# processor, and the ARM server then never needs Node's build tools.
set -euo pipefail

OUT="${1:?usage: bundle.sh <out.tgz>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# The API the console calls from the ops server. Same origin would be the ops
# server itself, which has no API; the main server answers for every host.
export VITE_PLATFORM_API_BASE="${VITE_PLATFORM_API_BASE:-https://praxisls.com/api/platform}"
# The watch service is beside the console on this server.
export VITE_OPS_WATCH_BASE="${VITE_OPS_WATCH_BASE:-/watch}"

if [ -z "${SKIP_CONSOLE_BUILD:-}" ]; then
  (cd "$ROOT/platform-console" && npm run build)
fi
test -f "$ROOT/platform-console/dist/index.html" || { echo "no console build in platform-console/dist" >&2; exit 1; }
# A console built without the API base would call the ops server for its data.
grep -rqs --include='*.js' "$VITE_PLATFORM_API_BASE" "$ROOT/platform-console/dist/assets" \
  || { echo "the console build does not carry $VITE_PLATFORM_API_BASE; rebuild with it set" >&2; exit 1; }

mkdir -p "$STAGE/edge" "$STAGE/site" "$STAGE/watch" "$STAGE/watcher" "$STAGE/backup-agent"
cp -R "$ROOT/ops-server/edge/conf" "$ROOT/ops-server/edge/docker-compose.yml" "$STAGE/edge/"
cp -R "$ROOT/platform-console/dist/." "$STAGE/site/"
cp "$ROOT/ops-server/watch/watch.js" "$ROOT/src/services/platform/watch-pass.js" "$ROOT/src/services/platform/backup-ladder.js" "$STAGE/watch/"
cp "$ROOT/ops/monitoring/watcher/watcher.js" "$ROOT/ops/monitoring/watcher/docker-compose.yml" "$ROOT/ops/monitoring/watcher/install.sh" "$ROOT/src/services/platform/alert-mail.js" "$STAGE/watcher/"
cp "$ROOT/ops-server/backup-agent/"{agent.js,mail.js,Dockerfile,docker-compose.yml,install.sh} "$ROOT/src/services/platform/backup-ladder.js" "$ROOT/src/services/platform/alert-mail.js" "$STAGE/backup-agent/"
cp "$ROOT/ops-server/deploy/"{install-all.sh,receive.sh,tls-mode.sh} "$STAGE/"

# The commit checked out, which is the one deployed (GITHUB_SHA names the run's
# trigger, which after a rollback Deploy is not what was shipped).
commit="$(git -C "$ROOT" rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
printf '%s\n' "$commit" > "$STAGE/VERSION"

# LF only: these run on Linux whatever machine built the bundle.
find "$STAGE" -type f \( -name '*.sh' -o -name 'Caddyfile' -o -name '*.yml' -o -name '*.js' -o -name 'Dockerfile' \) -not -path "$STAGE/site/*" \
  -exec sed -i 's/\r$//' {} +

tar -C "$STAGE" -czf "$OUT" .
echo "bundle $(cat "$STAGE/VERSION"): $(du -h "$OUT" | cut -f1)"
