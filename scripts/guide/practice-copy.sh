#!/usr/bin/env bash
# The practice copy the Help Center's pictures are taken on, in a cloud session (doc/HELP_CENTER.md §6.1).
#
#   bash scripts/guide/practice-copy.sh start            install what is missing, make a fresh copy, start the app
#   bash scripts/guide/practice-copy.sh restart          the same copy and its data, the app built and started again
#   bash scripts/guide/practice-copy.sh shots --stale    scripts/guide/shoot.js with these flags, on the copy's clock
#   bash scripts/guide/practice-copy.sh stop             stop the app, the database and Redis
#
# IT LIVES ON 01/12/2026. The sample data is written around that morning, and so is the clock of every
# picture. A company created on a later day has no books for it: from 1 January 2027 the sample could not be
# loaded at all ("The books have no month for 04/11/2026"), and what the server works out (days late, leave
# left, a new number's year) was of the day of the retake. So the database, the API, the worker and shoot.js
# run under libfaketime, which starts at 10:00 in Douala on that day. Redis keeps the real time (libfaketime
# breaks it, and it only counts how long things last), and so does the browser (scripts/guide/browser-server.js).
#
# It DROPS and makes again this machine's `praxis_platform` and `tenant_smartls` databases. It is for a cloud
# session's own machine: it refuses to run anywhere else, and never touches a deployed site.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

[ "${CLAUDE_CODE_REMOTE:-}" = true ] || [ "${PRACTICE_COPY:-}" = yes ] || {
  echo "This is for a cloud session: it drops this machine's praxis databases. PRACTICE_COPY=yes to run it all the same." >&2
  exit 1
}

WORK=${PRACTICE_DIR:-/tmp/praxis-practice}
SLUG=smartls
DAY=2026-12-01T09:00:00Z
CLOCK=$WORK/clock.env
mkdir -p "$WORK"

# Node 20 is the product's; a cloud image may have another.
if ! node -v | grep -q '^v20\.'; then
  [ -x "$WORK/node20/node_modules/.bin/node" ] || npm install --silent --no-audit --no-fund --prefix "$WORK/node20" node@20
  export PATH="$WORK/node20/node_modules/.bin:$PATH"
fi

lib() { find /usr/lib /lib -name libfaketimeMT.so.1 2>/dev/null | head -1; }

packages() {
  local want=()
  [ -n "$(lib)" ] || want+=(faketime)
  [ -e /usr/share/postgresql/16/extension/vector.control ] || want+=(postgresql-16-pgvector)
  [ ${#want[@]} = 0 ] && return
  apt-get install -y "${want[@]}" >"$WORK/apt.log" 2>&1 || { apt-get update >>"$WORK/apt.log" 2>&1; apt-get install -y "${want[@]}" >>"$WORK/apt.log" 2>&1; } ||
    { tail -20 "$WORK/apt.log" >&2; exit 1; }
}

# Is this number still the copy's API or worker? The list can outlive them, and numbers are used again.
ours() { [ -r "/proc/$1/cmdline" ] && tr '\0' ' ' 2>/dev/null <"/proc/$1/cmdline" | grep -qE 'src/(server|jobs/workers)\.js'; }

stop() {
  local p i
  for p in $(cat "$WORK/pids" 2>/dev/null || true); do
    ours "$p" || continue
    kill "$p" 2>/dev/null || true
    for i in $(seq 15); do ours "$p" || break; sleep 1; done
    if ours "$p"; then kill -9 "$p" 2>/dev/null || true; fi
  done
  : >"$WORK/pids"
  redis-cli shutdown nosave >/dev/null 2>&1 || true
  pg_ctlcluster 16 main stop -m fast >/dev/null 2>&1 || true
}

# Every process takes the same distance from the real time, so their clocks agree.
clock() {
  local off=$(($(date -u -d "$DAY" +%s) - $(date +%s)))
  cat >"$CLOCK" <<E
export LD_PRELOAD=$(lib)
export FAKETIME=${off}s
export FAKETIME_DONT_FAKE_MONOTONIC=1
export FAKETIME_DONT_RESET=1
export FAKETIME_NO_CACHE=1
E
}

# The browser the app draws its papers with crashes under libfaketime too: it gets the real time.
paper_browser() {
  local chromium
  chromium=$(node -p 'require("./src/services/chromium").resolveChromiumPath() || ""' | tail -1)
  [ -n "$chromium" ] || { echo "No Chromium for the app's papers: npx playwright install chromium" >&2; exit 1; }
  printf '#!/bin/sh\nunset LD_PRELOAD\nexec "%s" "$@"\n' "$chromium" >"$WORK/chromium"
  chmod +x "$WORK/chromium"
}

start() {
  [ -f .env ] || sed 's/^REDIS_PASSWORD=.*/REDIS_PASSWORD=/' .env.example >.env
  # Only ever a development database on this machine: what the .env or the session names is asked first.
  node -e 'require("./scripts/video/ground").guard(); process.exit(0)'
  packages
  stop
  if curl -s -o /dev/null http://127.0.0.1:8080/; then
    echo "Something else answers on port 8080: stop it first, or the pictures are of that app." >&2
    exit 1
  fi
  clock
  # An older build would be photographed, and recorded as today's screens.
  if [ ! -f client/dist/index.html ] || [ -n "$(find client/src client/public client/index.html packages/shared -newer client/dist/index.html -type f -not -path '*/node_modules/*' -print -quit)" ]; then
    (cd client && npm run build) >"$WORK/build.log" 2>&1 || { tail -20 "$WORK/build.log" >&2; exit 1; }
  fi
  # Postgres is started by its own user, who cannot read $WORK: the clock travels in the command.
  su postgres -c "$(tr '\n' ';' <"$CLOCK") /usr/lib/postgresql/16/bin/pg_ctl -w -D /var/lib/postgresql/16/main -o '-c config_file=/etc/postgresql/16/main/postgresql.conf' -l /var/log/postgresql/practice-copy.log start" >/dev/null
  su postgres -c "psql -qc \"ALTER USER postgres PASSWORD 'changeme'\""
  redis-server --daemonize yes --save "" --appendonly no --dir "$WORK" >/dev/null
  if [ "$1" = fresh ]; then
    su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS tenant_$SLUG WITH (FORCE)' -c 'DROP DATABASE IF EXISTS praxis_platform WITH (FORCE)'" >"$WORK/drop.log" 2>&1 ||
      { cat "$WORK/drop.log" >&2; exit 1; }
    (. "$CLOCK"; npm run db:migrate:platform && npm run db:provision -- --slug=$SLUG --name="Smart Logistics & Services Ltd" --plan=full &&
      node scripts/ai/sync-actions.js --tenant=$SLUG) >"$WORK/provision.log" 2>&1 ||
      { tail -20 "$WORK/provision.log" >&2; exit 1; }
  fi
  paper_browser
  export PUPPETEER_EXECUTABLE_PATH="$WORK/chromium"
  (. "$CLOCK"; exec setsid node src/server.js >"$WORK/api.log" 2>&1 </dev/null) & echo $! >"$WORK/pids"
  (. "$CLOCK"; exec setsid node src/jobs/workers.js >"$WORK/worker.log" 2>&1 </dev/null) & echo $! >>"$WORK/pids"
  local i
  for i in $(seq 60); do
    sleep 1 # first: a process that has not reached its own command yet is not "ours"
    ours "$(head -1 "$WORK/pids")" || break
    if curl -sf -o /dev/null -H "Host: $SLUG.praxisls.com" http://127.0.0.1:8080/; then
      echo "The practice copy is ready (logs in $WORK). Next: bash scripts/guide/practice-copy.sh shots --stale"
      return
    fi
  done
  tail -20 "$WORK/api.log" >&2
  exit 1
}

case "${1:-}" in
  start) start fresh ;;
  restart) start kept ;;
  stop) stop ;;
  shots) shift; [ -f "$CLOCK" ] || { echo "Start the copy first: bash scripts/guide/practice-copy.sh start" >&2; exit 1; }
    . "$CLOCK"
    [ "$(TZ=Africa/Douala date +%F)" = 2026-12-01 ] || { echo "The copy's clock has passed its day: bash scripts/guide/practice-copy.sh restart" >&2; exit 1; }
    exec node scripts/guide/shoot.js "$@" ;;
  *) sed -n '2,8p' scripts/guide/practice-copy.sh; exit 1 ;;
esac
