#!/usr/bin/env bash
# Install or update the live copy on the ops server (doc/STANDBY.md).
#
# Run by install-all.sh, as root, from the unpacked bundle. Idempotent. It
# copies the files, unpacks this commit's source for the agent to build, and
# (re)starts the agent. Everything else (the copy's Postgres, the tunnel, the
# app, the relay) is started by the agent once it holds the main server's
# settings.
#
# It never touches the copy's data, the keys it already made, or the local
# values in /opt/praxis-ops/standby/.env (this server's addresses, the relays'
# names), which are written once at setup and kept out of the repository.
set -euo pipefail
umask 022

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST=/opt/praxis-ops/standby
VERSION="$(tr -cd 'A-Za-z0-9._-' < "$SRC/../VERSION" 2>/dev/null || true)"
WATCH_GID=2470

install -d -m 755 "$DEST" "$DEST/agent" "$DEST/link" "$DEST/turn" "$DEST/turn/no-tls" "$DEST/src" "$DEST/appdata" "$DEST/appmedia" "$DEST/appuploads" "$DEST/logs"
install -d -m 700 "$DEST/secrets" "$DEST/secrets/link"
# status.json and role.json are read by the watch service (group 2470),
# nothing else here is. requests/ is where it leaves an accepted switch.
install -d -m 750 -o root -g "$WATCH_GID" "$DEST/state"
install -d -m 770 -o root -g "$WATCH_GID" "$DEST/requests"
install -d -m 755 "$DEST/certs"
# The app writes here as its own user (uid 1000 in the image).
chown 1000:1000 "$DEST/appdata" "$DEST/appmedia" "$DEST/appuploads" "$DEST/logs"

install -m 644 "$SRC/docker-compose.yml" "$DEST/docker-compose.yml"
install -m 644 "$SRC"/agent/*.js "$SRC/agent/Dockerfile" "$DEST/agent/"
install -m 644 "$SRC/link/Dockerfile" "$SRC/link/link.sh" "$DEST/link/"
install -m 755 "$SRC/turn/docker-entrypoint.sh" "$DEST/turn/docker-entrypoint.sh"

# This commit's source, for the agent to build the app image from (on this
# server, natively for ARM) when GitHub published no ARM image for it. Kept
# for the three newest commits.
if [ -f "$SRC/source.tar.gz" ] && [ -n "$VERSION" ]; then
  if [ ! -d "$DEST/src/$VERSION" ]; then
    rm -rf "$DEST/src/$VERSION.partial"
    install -d -m 755 "$DEST/src/$VERSION.partial"
    tar -xzf "$SRC/source.tar.gz" -C "$DEST/src/$VERSION.partial"
    mv "$DEST/src/$VERSION.partial" "$DEST/src/$VERSION"
  fi
  # The full commit id, so the agent can pull the image GitHub published for it.
  if [ -f "$SRC/COMMIT" ]; then install -m 644 "$SRC/COMMIT" "$DEST/src/$VERSION/COMMIT"; fi
  printf '%s\n' "$VERSION" > "$DEST/src/wanted.next"
  mv -f "$DEST/src/wanted.next" "$DEST/src/wanted"
  ls -1dt "$DEST/src"/*/ 2>/dev/null | tail -n +4 | while read -r old; do rm -rf "$old"; done
  echo "standby: source $VERSION ready for the agent to build"
fi

# Observer 1 must reach the main server DIRECTLY (its address, not a name that
# goes through Cloudflare's proxy): the outside watcher reads this file.
if [ -f "$DEST/.env" ]; then
  main_host="$(sed -n 's/^MAIN_HOST=//p' "$DEST/.env" | tr -cd '0-9.')"
  if [ -n "$main_host" ]; then
    want="$(printf 'WATCH_SERVER_HOST=%s\nWATCH_ORIGIN_IP=%s' "$main_host" "$main_host")"
    if [ "$(cat /opt/praxis-ops/monitoring/origin.env 2>/dev/null || true)" != "$want" ]; then
      printf '%s\n' "$want" > /opt/praxis-ops/monitoring/origin.env
      (cd /opt/praxis-ops/monitoring && docker compose up -d watcher >/dev/null 2>&1) || true
    fi
  fi
fi

if [ ! -f "$DEST/.env" ]; then
  echo "standby: no $DEST/.env (this server's addresses and the relays' names)."
  echo "         The live copy stays off until setup writes it (doc/STANDBY.md, Setup)."
  exit 0
fi

# This server's key for the tunnel to the main server, made once, here. Its
# public half goes into the main server's praxis-repl account at setup.
if [ ! -f "$DEST/secrets/link/link_key" ]; then
  ssh-keygen -q -t ed25519 -N "" -C "praxis-standby-link (ops server)" -f "$DEST/secrets/link/link_key"
  echo "standby: made the tunnel key; its public half (for the main server's praxis-repl account):"
  cat "$DEST/secrets/link/link_key.pub"
fi
chmod 600 "$DEST/secrets/link/link_key"
if [ ! -f "$DEST/secrets/link/known_hosts" ]; then
  echo "standby: no $DEST/secrets/link/known_hosts (the main server's host key); the tunnel waits for it"
fi

cd "$DEST"
docker compose build --quiet agent link
docker compose up -d agent
sleep 2
docker compose ps
echo "standby: agent started; it brings up the copy once it holds the main server's settings"
