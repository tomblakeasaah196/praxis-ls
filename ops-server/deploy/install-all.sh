#!/usr/bin/env bash
# Install one release on the ops server (doc/OPS_ADMIN_CONSOLE.md).
#
# Run by receive.sh, as root, from the unpacked bundle:
#   bash install-all.sh <release folder>
# FORCE=1 reinstalls every part even when nothing in it changed.
#
# Each part is installed ONLY when its files changed since the last deploy, so
# a console change does not restart the backup agent in the middle of a pull
# or of the Sunday restore test:
#
#   watcher        ops/monitoring/watcher (PR 2), by its own install.sh
#   backup agent   ops-server/backup-agent (PR 1), by its own install.sh
#   live copy      ops-server/standby (doc/STANDBY.md), by its own install.sh
#   edge           Caddy, the console's files and the watch service (PR 3)
#
# The edge's images are downloaded first, before any part is recreated.
#
# It never touches the backup key, the Drive settings, the mail file, the
# certificate choice (tls-mode.caddy) or any data.
set -euo pipefail
umask 022

SRC="$(cd "${1:-$(dirname "$0")}" && pwd)"
OPS=/opt/praxis-ops
STATE="$OPS/deploy-state"
EDGE="$OPS/edge"
VERSION="$(tr -cd 'A-Za-z0-9._-' < "$SRC/VERSION" 2>/dev/null || true)"
VERSION="${VERSION:-unknown}"
install -d -m 700 "$STATE"

# The images the edge runs, pinned by digest (the multi-arch index), as in
# edge/docker-compose.yml.
CADDY_IMAGE="caddy:2.8-alpine@sha256:af32e97399febea808609119bb21544d0265c58a02836576e32a2d082c262c17"
NODE_IMAGE="node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293"
# The watch service's user and group: not root, and not any login on the host.
WATCH_ID=2470

sum_of() { (cd "$SRC" && find "$@" -type f -print0 | sort -z | xargs -0 sha256sum) | sha256sum | cut -d' ' -f1; }
# True when the part's files differ from what the last deploy installed.
changed() {
  local name="$1"; shift
  NEW_SUM="$(sum_of "$@")"
  [ -n "${FORCE:-}" ] || [ "$(cat "$STATE/$name" 2>/dev/null || true)" != "$NEW_SUM" ]
}
installed() { printf '%s\n' "$NEW_SUM" > "$STATE/$1"; }

echo "== helpers"
install -m 755 "$SRC/receive.sh" /usr/local/sbin/praxis-ops-receive
install -m 755 "$SRC/tls-mode.sh" "$OPS/tls-mode.sh"

echo "== images (the web server and the watch service)"
# In a step of their own, one at a time and tried again (pull-images.sh), before
# the live copy's agent restarts below and starts swapping images itself. If the
# last try fails too, the other parts still get their update, and the edge part
# ends the run red.
edge_images=1
bash "$SRC/pull-images.sh" "$SRC/edge/docker-compose.yml" watch caddy || edge_images=0

echo "== watcher"
if changed watcher watcher; then
  bash "$SRC/watcher/install.sh"
  installed watcher
else
  echo "unchanged"
fi

echo "== backup agent"
if changed backups backup-agent; then
  (cd "$SRC/backup-agent" && bash install.sh)
  installed backups
else
  echo "unchanged"
fi

# The network the live copy and the web server share (it must exist before
# either compose project starts).
docker network inspect praxis-standby-net >/dev/null 2>&1 || docker network create praxis-standby-net >/dev/null
install -d -m 755 "$OPS/standby" "$OPS/standby/certs"

echo "== live copy (doc/STANDBY.md)"
# A failure here must not keep the console and the watch service from their
# update: it is reported, the edge is installed, and the run still fails at
# the end so the workflow shows it.
standby_failed=0
if changed standby standby; then
  if bash "$SRC/standby/install.sh"; then
    installed standby
  else
    echo "!! the live copy did not install; see above" >&2
    standby_failed=1
  fi
else
  echo "unchanged"
fi

echo "== edge (admin.praxisls.com and the watch service)"
if [ ! -f "$OPS/backups/secrets/backup.key" ]; then
  # Docker would create a FOLDER where the key belongs, which the backup agent
  # would then trip over. Stop instead.
  echo "no backup key at $OPS/backups/secrets/backup.key: the watch service cannot start" >&2
  exit 1
fi
install -d -m 755 "$EDGE" "$EDGE/conf" "$EDGE/local" "$EDGE/console" "$EDGE/console/releases" "$EDGE/watch"
install -d -m 700 -o "$WATCH_ID" -g "$WATCH_ID" "$EDGE/state"
install -d -m 750 -o root -g "$WATCH_ID" "$EDGE/secrets"

# The pass key, derived from the backup key HERE, so the internet-facing watch
# service never holds the backup key (src/services/platform/watch-pass.js,
# same derivation the main server signs with). Re-derived every deploy: a new
# backup key gives a new pass key, and the old passes stop working.
derived="$(docker run --rm --network none -v "$OPS/backups/secrets/backup.key:/k:ro" "$NODE_IMAGE" node -e '
  const t = require("fs").readFileSync("/k", "utf8");
  const m = /AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/.exec(t);
  if (!m) process.exit(2);
  process.stdout.write(require("crypto").createHmac("sha256", m[0]).update("praxis-ops-watch:v1").digest("hex"));
')"
printf '%s' "$derived" | grep -Eq '^[0-9a-f]{64}$' || { echo "could not derive the pass key from the backup key" >&2; exit 1; }
key_changed=0
if [ "$(cat "$EDGE/secrets/watch.key" 2>/dev/null || true)" != "$derived" ]; then
  # umask 077: the key is never readable by anyone else, not even for the
  # moment between writing it and the chmod below.
  (umask 077; printf '%s' "$derived" > "$EDGE/secrets/watch.key.new")
  chown "$WATCH_ID:$WATCH_ID" "$EDGE/secrets/watch.key.new"
  chmod 400 "$EDGE/secrets/watch.key.new"
  mv -f "$EDGE/secrets/watch.key.new" "$EDGE/secrets/watch.key"
  key_changed=1
fi
unset derived

# Read access to the backup folders for the watch service's group only. The
# sets in them are encrypted; the restore test's working folder and its key
# file stay root-only (the agent makes them 0700 and 0600).
chgrp "$WATCH_ID" "$OPS/backups/data" "$OPS/backups/state"
chmod 750 "$OPS/backups/data" "$OPS/backups/state"
if [ ! -f "$EDGE/local/tls-mode.caddy" ]; then
  # A first install starts on Caddy's own certificate: admin.praxisls.com does
  # not point here yet, and asking Let's Encrypt now would only fail.
  printf 'tls internal\n' > "$EDGE/local/tls-mode.caddy"
fi

# The console: a release folder per version AND content (a rebuild of the same
# commit is a different release), then one link swapped at once.
rel_name="$VERSION-$(sum_of site | cut -c1-12)"
rel="$EDGE/console/releases/$rel_name"
if [ ! -d "$rel" ]; then
  install -d -m 755 "$rel.partial"
  cp -R "$SRC/site/." "$rel.partial/"
  mv "$rel.partial" "$rel"
fi
ln -sfn "releases/$rel_name" "$EDGE/console/current.next"
mv -Tf "$EDGE/console/current.next" "$EDGE/console/current"
# Keep the three newest console releases, and always the one in use.
in_use="$(readlink "$EDGE/console/current")"
ls -1dt "$EDGE/console/releases"/*/ 2>/dev/null | tail -n +4 | while read -r old; do
  [ "releases/$(basename "$old")" = "$in_use" ] || rm -rf "$old"
done
echo "console: $rel_name"

# Before anything the web server or the watch service runs from is replaced, so
# the next deploy finds these parts still to do.
if [ "$edge_images" = 0 ]; then
  echo "!! the console is updated, but the web server and the watch service are NOT: their images did not download (see \"== images\" above)" >&2
  exit 1
fi

conf_changed=0
if changed edge-conf edge; then
  # Check the new Caddyfile before it replaces the one that works.
  check="$(mktemp -d)"
  cp "$SRC/edge/conf/Caddyfile" "$check/Caddyfile"
  if ! docker run --rm --network none -v "$check:/etc/caddy:ro" -v "$EDGE/local:/etc/caddy-local:ro" -v "$OPS/standby/certs:/certs:ro" "$CADDY_IMAGE" \
      caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>"$check/err"; then
    cat "$check/err" >&2
    rm -rf "$check"
    echo "the new Caddyfile does not validate; the running one is kept" >&2
    exit 1
  fi
  rm -rf "$check"
  install -m 644 "$SRC/edge/conf/Caddyfile" "$EDGE/conf/Caddyfile"
  install -m 644 "$SRC/edge/docker-compose.yml" "$EDGE/docker-compose.yml"
  conf_changed=1
  EDGE_SUM="$NEW_SUM"
fi

watch_changed=0
if changed watch watch; then
  install -m 644 "$SRC/watch/"*.js "$EDGE/watch/"
  watch_changed=1
  WATCH_SUM="$NEW_SUM"
fi

cd "$EDGE"
docker compose up -d
if [ "$watch_changed" = 1 ] || [ "$key_changed" = 1 ]; then
  docker compose restart watch
fi
# A new key alone restarts the watch service too, and has no sum to write down.
if [ "$watch_changed" = 1 ]; then
  printf '%s\n' "$WATCH_SUM" > "$STATE/watch"
fi
if [ "$conf_changed" = 1 ]; then
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  printf '%s\n' "$EDGE_SUM" > "$STATE/edge-conf"
fi

sleep 3
docker compose ps
code="$(docker compose exec -T watch node -e "require('http').get('http://127.0.0.1:8090/watch/health',r=>{console.log(r.statusCode);process.exit(0)}).on('error',()=>{console.log('none');process.exit(0)})")"
echo "watch service health: $code (204 = the outside watcher is checking)"
echo "certificate mode: $(bash "$OPS/tls-mode.sh")"
if [ "$standby_failed" = 1 ]; then
  echo "== done: $VERSION, EXCEPT the live copy (see above)" >&2
  exit 1
fi
echo "== done: $VERSION"
