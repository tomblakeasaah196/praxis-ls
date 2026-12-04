#!/usr/bin/env bash
# One-time setup, on EACH server: the account the other server's tunnel signs
# in to (doc/STANDBY.md, Setup). Run as root:
#
#   bash setup-repl-user.sh <port> "<the other server's public link key>"
#
#   main server:  port 5432, the ops server's key (the live copy reads from here)
#   ops server:   port 5433, the main server's key (the way back after a stand-in)
#
# The account has no shell and no password. Its one key may open exactly one
# forward, to 127.0.0.1:<port>, which is this server's Postgres on loopback,
# and nothing else: `restrict` turns off every other SSH feature, and
# `permitopen` names the only place a forward may go. Through it the other
# server reaches Postgres's login prompt, where it still needs the replication
# role's password. Running it again replaces the key.
set -euo pipefail

PORT="${1:?usage: setup-repl-user.sh <port> \"<public key>\"}"
KEY="${2:?usage: setup-repl-user.sh <port> \"<public key>\"}"
case "$PORT" in 5432|5433) ;; *) echo "port must be 5432 or 5433" >&2; exit 2 ;; esac
printf '%s' "$KEY" | grep -Eq '^ssh-ed25519 [A-Za-z0-9+/=]+( .*)?$' || { echo "not an ed25519 public key" >&2; exit 2; }

HOME_DIR=/var/lib/praxis-repl
if ! id praxis-repl >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$HOME_DIR" --shell /usr/sbin/nologin praxis-repl
fi
# No password at all (not even a locked one an admin could later set by mistake).
passwd -l praxis-repl >/dev/null 2>&1 || true
install -d -m 700 -o praxis-repl -g praxis-repl "$HOME_DIR/.ssh"
umask 077
printf 'restrict,port-forwarding,permitopen="127.0.0.1:%s",command="/usr/sbin/nologin" %s\n' "$PORT" "$KEY" > "$HOME_DIR/.ssh/authorized_keys"
chown praxis-repl:praxis-repl "$HOME_DIR/.ssh/authorized_keys"
chmod 600 "$HOME_DIR/.ssh/authorized_keys"
echo "praxis-repl may now open a tunnel to 127.0.0.1:$PORT and nothing else"
