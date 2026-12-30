#!/usr/bin/env bash
# Install, check or update the call server for group calls
# (doc/GROUP_CALLS_SERVER_SETUP.md explains every step, and how to move it).
#
# Run it BY HAND from the app directory (where .env and docker-compose.yml
# are), as root:
#
#   sudo bash scripts/group-calls-setup.sh --check    say what it would do
#   sudo bash scripts/group-calls-setup.sh            do it
#   sudo bash scripts/group-calls-setup.sh --update   put a new version in place
#   sudo bash scripts/group-calls-setup.sh --off      stop it, offer no group calls
#   sudo bash scripts/group-calls-setup.sh --at https://calls.example.com
#                        use a call server on a machine of its own, already
#                        started there from docker/sfu/own-server (another
#                        server, AWS, Azure). `--at here` comes back.
#
#   --node-ip <address>  the public address browsers are given (found by itself
#                        otherwise: the relay's, else this machine's)
#   --wait-minutes <n>   how long to wait for people to finish (default 45)
#
# It is NOT a deploy step: it writes keys, changes nginx and restarts the API.
# scripts/deploy.sh never touches the call server, so a deploy never cuts a
# group call; only --update replaces it, and only when no room is in use.
#
# Safe to run again: it keeps the key pair it made, changes only what is not
# already right, and touches nothing of a one-to-one call but the relay's speed
# limit, once, when nobody is on a call. It gives this machine more room for sound
# that waits (one line in /etc/sysctl.d). Before changing .env or nginx it keeps
# a copy, and puts nginx back exactly as it was if `nginx -t` refuses the
# change. It deletes nothing, ever.
set -euo pipefail

MODE=install; NODE_IP=""; WAIT_MIN=45; AT=""
ENV_FILE="${ENV_FILE:-.env}"
SITES_DIR="${NGINX_SITES_DIR:-/etc/nginx/sites-enabled}"
SNIPPET_DIR="${NGINX_SNIPPET_DIR:-/etc/nginx/snippets}"
BACKUP_DIR="${NGINX_BACKUP_DIR:-/etc/nginx/praxis-backups}"
SNIPPET=praxis-group-calls.conf
INCLUDE="include snippets/$SNIPPET;"
UPSTREAM="${NGINX_UPSTREAM:-praxis_api}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
RELAY_BPS=200000
SYSCTL_DIR="${SYSCTL_DIR:-/etc/sysctl.d}"
BUFFER=5000000; BUFFER_FILE="$SYSCTL_DIR/60-praxis-group-calls.conf"; RAISED=0
PAUSED=0; KEPT=""

die() { printf 'FATAL: %s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check; shift ;;
    --update) MODE=update; shift ;;
    --off) MODE=off; shift ;;
    --at) AT="${2:-}"; [ -n "$AT" ] || die "--at needs an address, or the word here"; shift 2 ;;
    --node-ip) NODE_IP="${2:-}"; shift 2 ;;
    --wait-minutes) WAIT_MIN="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,/^set -eu/{/^#/p;}' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
case "$NODE_IP" in *[!0-9.]*) die "--node-ip '$NODE_IP' is not an IPv4 address" ;; esac
case "$WAIT_MIN" in ''|*[!0-9]*) die "--wait-minutes must be a number" ;; esac
AT="${AT%/}"
if [ -n "$AT" ]; then
  [ "$MODE" = install ] || die "--at goes alone"
  if [ "$AT" != here ]; then
    printf '%s\n' "$AT" | grep -qE '^https://[A-Za-z0-9.-]+(:[0-9]+)?$' || die "--at '$AT' is not an address like https://calls.example.com"
    MODE=at
  fi
fi
[ -f "$ENV_FILE" ] || die "$ENV_FILE not found: run this from the app directory"
[ -f docker-compose.yml ] || die "docker-compose.yml not found: run this from the app directory"
# Counted, never `| grep -q`: grep then leaves at its first match, the program
# before it is cut off, and with pipefail a found line reads as "not found".
[ "$(tr -d '\r' < docker-compose.yml | grep -c '^  sfu:$' || true)" -gt 0 ] || die "docker-compose.yml has no sfu service: update the code first"
if [ "$MODE" != check ] && [ "${GROUP_CALLS_TEST:-0}" != 1 ]; then
  [ "$(id -u)" = 0 ] || die "run as root (it changes nginx and restarts containers)"
fi

get_env() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r'; }
set_env() { # KEY VALUE, replaced in place or added; no value here has a | or a newline
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"
  else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
keep_env() {
  KEPT="$ENV_FILE.bak-group-calls-$(date +%Y%m%d%H%M%S)"
  cp -p "$ENV_FILE" "$KEPT"
  say "kept a copy of $ENV_FILE as $KEPT"
  [ ! -s "$ENV_FILE" ] || [ -z "$(tail -c 1 "$ENV_FILE")" ] || echo >> "$ENV_FILE"
}
sfu() { docker compose --profile group-calls "$@"; }
ask() { docker compose exec -T api node scripts/group-calls-server.js "$1" 2>/dev/null | tail -n 1 | tr -d '\r'; }
key_pair() { # makes one only where there is none
  if [ -n "$(get_env SFU_API_KEY)" ] && [ -n "$(get_env SFU_API_SECRET)" ]; then say "kept the key pair that was there"; return; fi
  command -v openssl >/dev/null || die "openssl is needed to make the key pair"
  set_env SFU_API_KEY "praxis$(openssl rand -hex 6)"
  set_env SFU_API_SECRET "$(openssl rand -hex 32)"
  say "made the key pair"
}
# The address of a call server on a machine of its own, or nothing when it is here.
elsewhere() {
  local a; a="$(get_env SFU_INTERNAL_URL)"
  if printf '%s\n' "$a" | grep -qE '^https?://(sfu|localhost|127\.0\.0\.1)([:/]|$)'; then a=""; fi
  say "$a"
}
# How much sound may wait for the call server. Linux allows about 0.2 MB, which many
# voices at once fill in a tenth of a second, and a shared machine sometimes loses its
# processor for longer: what does not fit is lost. LiveKit asks for 5 MB when it
# starts. It is one setting for the whole machine: a container cannot have its own.
buffer_is_right() {
  local n; n="$(sysctl -n net.core.rmem_max 2>/dev/null | tr -d '\r' || true)"
  case "$n" in ''|*[!0-9]*) return 0 ;; esac # this machine does not say: leave it
  [ "$n" -ge "$BUFFER" ]
}
raise_buffer() {
  if buffer_is_right; then return 0; fi
  install -d "$SYSCTL_DIR"
  printf '%s\n' "# The call server for group calls: room for the sound that waits (scripts/group-calls-setup.sh)." \
    "net.core.rmem_max = $BUFFER" > "$BUFFER_FILE"
  sysctl -q -p "$BUFFER_FILE" >/dev/null 2>&1 || true
  if buffer_is_right; then RAISED=1; say "raised the sound buffer to $BUFFER bytes ($BUFFER_FILE)"
  else say "SOUND BUFFER NOT RAISED: this machine refuses it. Group calls work, with less room for a slow moment."; fi
}
answers() { curl -fsS --max-time 3 http://127.0.0.1:7880/ >/dev/null 2>&1; }

# ── nginx: which site files need the block ──────────────────────────────────
# One line is added above every `location / {` that goes to the app. A server
# block that already has it is left alone.
with_include() { # FILE: prints the file as it should be
  awk -v inc="$INCLUDE" -v up="$UPSTREAM" '
    { line[NR] = $0 }
    END {
      for (i = 1; i <= NR; i++) {
        if (line[i] ~ /^[ \t]*location[ \t]+\/[ \t]*\{/) {
          depth = 0; app = 0
          for (j = i; j <= NR; j++) {
            l = line[j]; sub(/#.*/, "", l)
            if (l ~ ("proxy_pass[ \t]+https?://" up "[ \t]*;")) app = 1
            depth += gsub(/\{/, "{", l); depth -= gsub(/\}/, "}", l)
            if (depth == 0) break
          }
          if (app && index(line[i - 1], inc) == 0) {
            pad = line[i]; sub(/location.*/, "", pad)
            print pad inc
          }
        }
        print line[i]
      }
    }' "$1"
}
site_files() { # the real files behind sites-enabled, once each
  local f
  for f in "$SITES_DIR"/*; do if [ -f "$f" ]; then readlink -f "$f"; fi; done | sort -u
}
sites_to_change() {
  local f
  while read -r f; do
    [ -n "$f" ] || continue
    # Counted, not compared: a file without a final newline is not a change.
    if [ "$(with_include "$f" | grep -cF "$INCLUDE" || true)" -gt "$(grep -cF "$INCLUDE" "$f" || true)" ]; then printf '%s\n' "$f"; fi
  done < <(site_files)
}
sites_with_app() {
  local f
  while read -r f; do
    if grep -qE "proxy_pass[[:space:]]+https?://$UPSTREAM[[:space:]]*;" "$f"; then printf '%s\n' "$f"; fi
  done < <(site_files)
}
count() { grep -c . || true; }

# ── the public address browsers are given ───────────────────────────────────
public_address() {
  if [ -n "$NODE_IP" ]; then say "$NODE_IP"; return; fi
  local a
  a="$(get_env SFU_NODE_IP)"
  if [ -z "$a" ]; then a="$(get_env TURN_EXTERNAL_IP)"; a="${a%%/*}"; fi
  if [ -z "$a" ]; then
    a="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
    case "$a" in
      10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.6[4-9].*|127.*|"")
        # Behind a cloud's own address translation: ask what the world sees.
        a="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)" ;;
    esac
  fi
  say "$a"
}

wait_until_nobody() { # QUESTION WORDS: waits for the answer 0
  local n i=0 max=$((WAIT_MIN * 4))
  while :; do
    n="$(ask "$1" || true)"
    case "$n" in
      0) return 0 ;;
      ''|*[!0-9]*) die "could not find out whether $2 (is the api container running?). Nothing more was changed." ;;
    esac
    [ "$i" -lt "$max" ] || return 1
    if [ $((i % 4)) -eq 0 ]; then say "   $n $2; waiting ($((i / 4)) of $WAIT_MIN min)"; fi
    i=$((i + 1)); sleep "${GROUP_CALLS_POLL_S:-15}"
  done
}

resume() { if [ "$PAUSED" = 1 ]; then ask resume >/dev/null || true; PAUSED=0; fi; }
trap resume EXIT

wait_for_answer() {
  local i=0
  until answers; do
    i=$((i + 1))
    if [ "$i" -gt 30 ]; then
      sfu logs --tail 20 sfu >&2 || true
      die "the call server did not answer within 30 s"
    fi
    sleep 1
  done
  say "the call server answers on 127.0.0.1:7880"
}

restart_app() { # the same commands and order as scripts/deploy.sh
  docker compose up -d --no-build --no-deps --force-recreate --wait api-standby
  docker compose up -d --no-build --no-deps --force-recreate --wait api
  docker compose up -d --no-build --no-deps --force-recreate worker
  say "restarted api-standby, api and worker, one after the other"
}

app_agrees() { [ "$(ask check | cut -c1-3)" = "yes" ]; }

# ── --check ─────────────────────────────────────────────────────────────────
if [ "$MODE" = check ]; then
  if [ -n "$(elsewhere)" ]; then
    say "the call server is on a machine of its own: $(elsewhere)"
    say "- it answers the app: $(ask check || true)"
    say "- nothing to install here. To bring it back to this server: --at here"
    exit 0
  fi
  say "call server for group calls: what an install would do (nothing is changed)"
  if [ -n "$(get_env SFU_API_KEY)" ] && [ -n "$(get_env SFU_API_SECRET)" ]; then say "- key pair: there already, kept"
  else say "- key pair: would be made and written to $ENV_FILE"; fi
  if [ -n "$(public_address)" ]; then say "- public address: found"
  else say "- public address: NOT found, give it with --node-ip"; fi
  if answers; then say "- container: running and answering"
  else
    say "- container: would be started (7880 for this machine only, 7882/udp and 7881/tcp for everyone)"
    if command -v ss >/dev/null && [ "$(ss -tulnH 2>/dev/null | awk '{print $5}' | grep -cE ':(7880|7881|7882)$' || true)" -gt 0 ]; then
      say "- PORTS: something else already uses 7880, 7881 or 7882"
    fi
  fi
  if buffer_is_right; then say "- sound buffer: right already"
  else say "- sound buffer: would be raised to $BUFFER bytes, for this machine"; fi
  say "- nginx: $(sites_with_app | count) site file(s) go to the app, $(sites_to_change | count) would get the group calls block"
  if [ -z "$(get_env TURN_HOST)" ]; then say "- relay: none on this server"
  elif [ "$(get_env TURN_MAX_BPS)" = "$RELAY_BPS" ]; then say "- relay: its speed limit is right already"
  else say "- relay: its speed limit would be raised to $RELAY_BPS, once nobody is on a call"; fi
  live="$(ask calls || true)"
  say "- calls live now: ${live:-could not find out}"
  exit 0
fi

# ── --off ───────────────────────────────────────────────────────────────────
if [ "$MODE" = off ]; then
  [ -n "$(get_env SFU_API_KEY)" ] || die "there is no call server here"
  ask pause >/dev/null || die "could not hold new group calls back: is the api container running?"
  PAUSED=1
  wait_until_nobody rooms "group call(s) still have people in them" \
    || die "people are still in group calls after $WAIT_MIN minutes: nothing was changed"
  keep_env
  set_env SFU_API_KEY ""
  set_env SFU_API_SECRET ""
  restart_app
  if [ -z "$(elsewhere)" ]; then sfu stop sfu; fi
  say "Group calls are off. One-to-one calls are untouched. Run this without --off to have them back."
  exit 0
fi

# ── --update ────────────────────────────────────────────────────────────────
if [ "$MODE" = update ]; then
  [ -z "$(elsewhere)" ] || die "the call server is on a machine of its own ($(elsewhere)): update it there, see doc/GROUP_CALLS_SERVER_SETUP.md"
  [ -n "$(get_env SFU_API_KEY)" ] || die "there is no call server here to update: run without --update first"
  sfu pull sfu
  ask pause >/dev/null || die "could not hold new group calls back: is the api container running?"
  PAUSED=1
  say "no new group call starts from now; waiting for the ones in progress"
  wait_until_nobody rooms "group call(s) still have people in them" \
    || die "people are still in group calls after $WAIT_MIN minutes: nothing was replaced, group calls may start again"
  raise_buffer
  sfu up -d --no-deps --force-recreate sfu
  wait_for_answer
  app_agrees || die "the new call server refuses the app: docker compose --profile group-calls logs sfu"
  resume
  say "updated. Group calls may start again."
  exit 0
fi

# ── --at https://... ────────────────────────────────────────────────────────
if [ "$MODE" = at ]; then
  if [ -n "$(get_env SFU_API_KEY)" ]; then
    # A call in progress stays on the server it started on, where the app would
    # no longer look for it: none may be open while the address changes.
    ask pause >/dev/null || die "could not hold new group calls back: is the api container running?"
    PAUSED=1
    if app_agrees; then
      wait_until_nobody rooms "group call(s) still have people in them" \
        || die "people are still in group calls after $WAIT_MIN minutes: nothing was changed"
    fi
  fi
  keep_env
  key_pair
  set_env SFU_INTERNAL_URL "$AT"
  set_env SFU_PUBLIC_URL "wss://${AT#https://}"
  restart_app
  if ! app_agrees; then
    cat "$KEPT" > "$ENV_FILE"
    restart_app
    die "$AT does not take orders from this app: everything is as it was before.
       Check there: the same key pair as in $ENV_FILE, this server's address in
       PRAXIS_SERVER_IPS, and ports 80 and 443 open."
  fi
  resume
  say "Group calls now use $AT. The call server on this machine, if there was one, still runs:"
  say "once the new one has proved itself, docker compose --profile group-calls stop sfu"
  say "Now prove it from a phone: Smart Comms, Setup, Test Calls, the Group Calls line."
  exit 0
fi

# ── install ─────────────────────────────────────────────────────────────────
if [ "$AT" != here ] && [ -n "$(elsewhere)" ]; then
  die "the call server is on a machine of its own ($(elsewhere)). To bring it back to this server: --at here"
fi
address="$(public_address)"
[ -n "$address" ] || die "the public address was not found: run again with --node-ip <address>"
[ "$(sites_with_app | count)" -gt 0 ] || die "no nginx site in $SITES_DIR goes to $UPSTREAM"

keep_env
key_pair
set_env SFU_NODE_IP "$address"
if [ "$AT" = here ]; then set_env SFU_PUBLIC_URL ""; set_env SFU_INTERNAL_URL "http://sfu:7880"; fi
[ -n "$(get_env SFU_INTERNAL_URL)" ] || set_env SFU_INTERNAL_URL "http://sfu:7880"

# The container, before anything points at it.
WAS_RUNNING=0; if answers; then WAS_RUNNING=1; fi
raise_buffer
sfu up -d --no-deps sfu
wait_for_answer

# nginx: every site or none.
install -d "$SNIPPET_DIR" "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
[ ! -f "$SNIPPET_DIR/$SNIPPET" ] || cp -p "$SNIPPET_DIR/$SNIPPET" "$BACKUP_DIR/$SNIPPET.$stamp"
install -m 0644 "$HERE/ops/nginx/$SNIPPET" "$SNIPPET_DIR/$SNIPPET"
mapfile -t files < <(sites_to_change)
for f in ${files[@]+"${files[@]}"}; do
  cp -p "$f" "$BACKUP_DIR/$(basename "$f").pre-group-calls-$stamp"
  changed="$(with_include "$f")"
  printf '%s\n' "$changed" > "$f" # in place: the file keeps its owner and mode
done
if nginx -t 2>/dev/null; then
  nginx -s reload
  say "nginx: ${#files[@]} site file(s) got the group calls block (copies in $BACKUP_DIR)"
else
  nginx -t || true
  for f in ${files[@]+"${files[@]}"}; do cat "$BACKUP_DIR/$(basename "$f").pre-group-calls-$stamp" > "$f"; done
  nginx -t || true
  die "nginx refused the change: every site is back as it was, and nginx was not reloaded.
       The call server runs, but nothing offers it yet."
fi

# The app learns the key pair. Nobody sees a difference until an organisation
# has the group calls feature.
restart_app
app_agrees || die "the app cannot use the call server: docker compose --profile group-calls logs sfu"
say "the app and the call server know each other"

# The relay's limit is made for two voices. Replacing the relay cuts the calls
# that go through it at that moment, so: only when nobody is on a call.
if [ -n "$(get_env TURN_HOST)" ] && [ "$(get_env TURN_MAX_BPS)" != "$RELAY_BPS" ]; then
  if wait_until_nobody calls "call(s) in progress"; then
    set_env TURN_MAX_BPS "$RELAY_BPS"
    docker compose --profile turn up -d --no-deps --force-recreate turn
    say "relay: speed limit raised to $RELAY_BPS bytes a second for one connection"
  else
    say "RELAY NOT CHANGED: people were still on calls after $WAIT_MIN minutes. Run this again later."
  fi
fi
# One that was already running asked for its buffer before it was raised.
if [ "$RAISED" = 1 ] && [ "$WAS_RUNNING" = 1 ]; then
  say "the call server takes the new sound buffer when it starts: run this once with --update"
fi
say ""
say "Installed. If your hosting provider has its own firewall, open there: UDP 7882 and TCP 7881."
say "Then prove it from a phone: Smart Comms, Setup, Test Calls, the Group Calls line."
