#!/bin/sh
# Keep one SSH tunnel open to the other server's Postgres (doc/STANDBY.md).
#
#   REMOTE_HOST  the other server's address
#   REMOTE_USER  the account there that may only open this tunnel (praxis-repl)
#   LOCAL_PORT   where the other server's Postgres appears in this container
#   REMOTE_PORT  where that Postgres listens on the other server's loopback
#
# /secrets/link_key is this server's key; /secrets/known_hosts holds the other
# server's host key, so a stranger answering at that address is refused rather
# than trusted on sight. On the other side the key may open exactly this one
# forward and nothing else (authorized_keys: restrict,port-forwarding,
# permitopen="127.0.0.1:<port>"), with no shell.
set -u

if [ -z "${REMOTE_HOST:-}" ]; then
  echo "link: REMOTE_HOST is not set; nothing to connect to" >&2
  exec sleep infinity
fi

wait_s=5
while true; do
  started=$(date +%s)
  ssh -N -T \
    -i /secrets/link_key \
    -o IdentitiesOnly=yes \
    -o UserKnownHostsFile=/secrets/known_hosts \
    -o StrictHostKeyChecking=yes \
    -o ExitOnForwardFailure=yes \
    -o ServerAliveInterval=10 \
    -o ServerAliveCountMax=3 \
    -o ConnectTimeout=15 \
    -o TCPKeepAlive=yes \
    -L "0.0.0.0:${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT}" \
    "${REMOTE_USER}@${REMOTE_HOST}"
  code=$?
  # A tunnel that stayed up a while is reconnected at once; one that keeps
  # failing backs off to a minute, so a dead server is not hammered.
  if [ $(( $(date +%s) - started )) -gt 60 ]; then wait_s=5; else wait_s=$(( wait_s * 2 )); [ "$wait_s" -gt 60 ] && wait_s=60; fi
  echo "link: tunnel to ${REMOTE_HOST} closed (ssh exit ${code}); reconnecting in ${wait_s} s" >&2
  sleep "$wait_s"
done
