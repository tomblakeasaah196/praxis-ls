#!/usr/bin/env bash
# The main server's nginx behind Cloudflare's proxy (doc/STANDBY_RUNBOOK.md,
# section 9). Run once on the main server, as root, at the cutover:
#
#   bash cloudflare-real-ip.sh
#
# Behind the proxy every request arrives from a Cloudflare address, so the
# login rate limits, the audit trail and fail2ban would all see Cloudflare. This
# tells nginx to take the visitor's address from CF-Connecting-IP, but ONLY on
# requests that really come from Cloudflare's published ranges (fetched now from
# www.cloudflare.com/ips), so nobody can claim another address by connecting
# directly. The app then receives it as X-Real-IP / X-Forwarded-For as before.
#
# Checked with `nginx -t` before nginx reloads; the old file is restored if the
# check fails. Run again to refresh the ranges (they change rarely).
set -euo pipefail

CONF=/etc/nginx/conf.d/cloudflare-real-ip.conf
tmp="$(mktemp)"
{
  echo "# Written by ops-server/standby/cloudflare-real-ip.sh on $(date -u +%FT%TZ). Do not edit."
  echo "# The visitor's address from Cloudflare's header, on requests from Cloudflare only."
  for list in ips-v4 ips-v6; do
    curl -fsS --max-time 20 "https://www.cloudflare.com/$list" | while read -r range; do
      printf '%s' "$range" | grep -Eq '^[0-9a-fA-F:.]+/[0-9]+$' && echo "set_real_ip_from $range;"
    done
  done
  echo "real_ip_header CF-Connecting-IP;"
} > "$tmp"
count="$(grep -c '^set_real_ip_from' "$tmp" || true)"
if [ "$count" -lt 10 ]; then
  echo "only $count ranges fetched from Cloudflare; nothing changed" >&2
  rm -f "$tmp"
  exit 1
fi
backup=""
if [ -f "$CONF" ]; then backup="$(mktemp)"; cp "$CONF" "$backup"; fi
install -m 644 "$tmp" "$CONF"
rm -f "$tmp"
if nginx -t 2>/dev/null; then
  systemctl reload nginx
  echo "nginx now reads the visitor's address from Cloudflare ($count ranges)"
else
  if [ -n "$backup" ]; then cp "$backup" "$CONF"; else rm -f "$CONF"; fi
  nginx -t || true
  echo "nginx refused the new file; the previous state is restored" >&2
  exit 1
fi
