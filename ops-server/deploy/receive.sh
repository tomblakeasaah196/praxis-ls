#!/usr/bin/env bash
# The ONE thing the ops-server deploy key may run (doc/OPS_ADMIN_CONSOLE.md).
#
# Installed as /usr/local/sbin/praxis-ops-receive by bootstrap.sh and kept up
# to date by install-all.sh. The deploy key's authorized_keys line forces
# `sudo -n /usr/local/sbin/praxis-ops-receive`, so whatever the caller asks to
# run, this runs instead: it reads one bundle (bundle.sh) from standard input,
# unpacks it into a new release folder, and installs it. No shell, no
# forwarding, no other command.
set -euo pipefail
umask 022

BASE=/opt/praxis-ops/releases
MAX_BYTES=$((300 * 1024 * 1024))
KEEP=5

install -d -m 755 /opt/praxis-ops "$BASE"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
dir="$BASE/$stamp"
install -d -m 755 "$dir"
tmp="$dir.tgz"

# head -c caps what a caller can make this server write.
head -c "$((MAX_BYTES + 1))" > "$tmp"
size="$(stat -c %s "$tmp")"
if [ "$size" -gt "$MAX_BYTES" ] || [ "$size" -eq 0 ]; then
  rm -rf "$tmp" "$dir"
  echo "refused: the bundle is empty or larger than $MAX_BYTES bytes" >&2
  exit 1
fi
# No absolute paths and no climbing out of the release folder.
if tar -tzf "$tmp" | grep -Eq '(^/|(^|/)\.\.(/|$))'; then
  rm -rf "$tmp" "$dir"
  echo "refused: the bundle names a path outside its folder" >&2
  exit 1
fi
tar -xzf "$tmp" -C "$dir" --no-same-owner
rm -f "$tmp"
chown -R root:root "$dir"

echo "release $stamp: $(cat "$dir/VERSION" 2>/dev/null || echo '?')"
bash "$dir/install-all.sh" "$dir"

# Keep the last few releases, for a look back; the newest is in use.
ls -1d "$BASE"/*/ 2>/dev/null | sort | head -n -"$KEEP" | xargs -r rm -rf
