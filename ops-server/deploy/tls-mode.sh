#!/usr/bin/env bash
# Which certificate admin.praxisls.com uses on the ops server
# (doc/OPS_ADMIN_CONSOLE.md, "The switch").
#
#   sudo bash /opt/praxis-ops/tls-mode.sh internal   # before the DNS switch
#   sudo bash /opt/praxis-ops/tls-mode.sh acme       # once DNS points here
#   sudo bash /opt/praxis-ops/tls-mode.sh            # say which is set
#
# internal: Caddy's own certificate. Browsers do not trust it; it exists so the
#   whole site can be checked with `curl --resolve ... -k` before the switch,
#   while admin.praxisls.com still points at the main server.
# acme: a Let's Encrypt certificate, fetched over HTTP the moment this is set.
#   Let's Encrypt must already see admin.praxisls.com pointing HERE, or it
#   fails (and counts against a limit of 5 failures an hour), so set it only
#   after the switch, once public DNS shows this server's address.
#
# The setting is server state: a deploy never changes it.
set -euo pipefail
FILE=/opt/praxis-ops/edge/local/tls-mode.caddy

case "${1:-}" in
  internal) printf 'tls internal\n' > "$FILE" ;;
  acme) printf '# Let'"'"'s Encrypt (Caddy'"'"'s default), over HTTP\n' > "$FILE" ;;
  "")
    if grep -q '^tls internal' "$FILE" 2>/dev/null; then echo internal; else echo acme; fi
    exit 0
    ;;
  *) echo "usage: tls-mode.sh [internal|acme]" >&2; exit 2 ;;
esac
chmod 644 "$FILE"
cd /opt/praxis-ops/edge
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
echo "admin.praxisls.com now uses: $1"
