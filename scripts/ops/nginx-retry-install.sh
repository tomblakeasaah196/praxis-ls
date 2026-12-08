#!/usr/bin/env bash
# One-time swap on the main server (audit of 08/12/2026, Infra 1): replace the
# hand-written `proxy_next_upstream error timeout http_502 http_503;` line in
# the nginx sites with an include of the snippet that scripts/deploy.sh keeps
# up to date (ops/nginx/praxis-proxy-retry.conf).
#
# A LIVE CHANGE TO THE HOST'S NGINX: run it only with the owner's yes.
#
#   sudo bash scripts/ops/nginx-retry-install.sh          # do it
#   sudo bash scripts/ops/nginx-retry-install.sh --check  # say what it would do
#
# Safe to run twice. Every site file it changes is backed up beside itself
# first (<file>.pre-retry-<timestamp>, outside sites-enabled so nginx does not
# load it), `nginx -t` must pass before the reload, and on a failed test every
# file is put back exactly as it was.
set -euo pipefail

SITES_DIR="${NGINX_SITES_DIR:-/etc/nginx/sites-available}"
SNIPPET_DIR="${NGINX_SNIPPET_DIR:-/etc/nginx/snippets}"
SNIPPET="praxis-proxy-retry.conf"
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP_DIR="${NGINX_BACKUP_DIR:-/etc/nginx/praxis-backups}"
OLD_LINE='proxy_next_upstream error timeout http_502 http_503;'
CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

mapfile -t FILES < <(grep -l -F "$OLD_LINE" "$SITES_DIR"/* 2>/dev/null || true)
if [ "${#FILES[@]}" -eq 0 ]; then
  echo "nothing to do: no site in $SITES_DIR has the old retry line"
  exit 0
fi
echo "sites to change: ${FILES[*]}"
if [ "$CHECK" = "1" ]; then exit 0; fi

mkdir -p "$SNIPPET_DIR" "$BACKUP_DIR"
install -m 0644 "$HERE/ops/nginx/$SNIPPET" "$SNIPPET_DIR/$SNIPPET"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
for f in "${FILES[@]}"; do
  cp -p "$f" "$BACKUP_DIR/$(basename "$f").pre-retry-$STAMP"
  sed -i "s#${OLD_LINE}#include snippets/${SNIPPET};#" "$f"
done

if nginx -t; then
  nginx -s reload
  echo "installed: nginx retries POST/PATCH/DELETE on the standby during a deploy"
else
  echo "!! nginx -t failed: putting every site back as it was"
  for f in "${FILES[@]}"; do
    cp -p "$BACKUP_DIR/$(basename "$f").pre-retry-$STAMP" "$f"
  done
  nginx -t && echo "   restored; nginx was not reloaded"
  exit 1
fi
