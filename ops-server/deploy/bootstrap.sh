#!/usr/bin/env bash
# One time, by hand, on the ops server: let GitHub deploy to it
# (doc/OPS_ADMIN_CONSOLE.md, "The deploy key").
#
#   sudo bash bootstrap.sh "<the deploy key's PUBLIC half, one line>"
#
# Creates the user `praxis-deploy`, which can do exactly one thing: hand a
# bundle to /usr/local/sbin/praxis-ops-receive. Its key is forced to that
# command and has no shell, forwarding or terminal (`restrict`). Re-running
# replaces the key, which is how it is rotated.
set -euo pipefail

PUB="${1:?usage: bootstrap.sh \"ssh-ed25519 AAAA... comment\"}"
case "$PUB" in ssh-ed25519\ *) ;; *) echo "expected an ssh-ed25519 public key" >&2; exit 1 ;; esac
HERE="$(cd "$(dirname "$0")" && pwd)"
USER_NAME=praxis-deploy

if ! id "$USER_NAME" >/dev/null 2>&1; then
  # A real shell is needed for sshd to run the forced command; the key's
  # options are what stop it being used as one.
  useradd --system --create-home --shell /bin/sh "$USER_NAME"
fi
passwd -l "$USER_NAME" >/dev/null

install -m 755 "$HERE/receive.sh" /usr/local/sbin/praxis-ops-receive
printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/praxis-ops-receive\n' "$USER_NAME" > /etc/sudoers.d/praxis-deploy
chmod 440 /etc/sudoers.d/praxis-deploy
visudo -cf /etc/sudoers.d/praxis-deploy >/dev/null

home="$(getent passwd "$USER_NAME" | cut -d: -f6)"
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$home/.ssh"
printf 'restrict,command="sudo -n /usr/local/sbin/praxis-ops-receive" %s\n' "$PUB" > "$home/.ssh/authorized_keys"
chown "$USER_NAME:$USER_NAME" "$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"
echo "praxis-deploy is ready: its key can only hand over a bundle"
