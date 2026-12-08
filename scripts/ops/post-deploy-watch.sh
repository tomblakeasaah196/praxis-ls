#!/usr/bin/env bash
# Watch a fresh deploy for ten minutes and cure it without a person
# (incident 2026-12-07).
#
#   bash scripts/ops/post-deploy-watch.sh <build-sha> <previous-sha>
#
# Started by scripts/deploy.sh, in the background, once a deploy has passed
# every gate. On 7 Dec every gate passed: the deploy was fine at 11:34 and the
# SmartLS connections were all leaked by 11:40, during the burst of reloads a
# new build causes. Nothing was watching by then, and the site stayed down for
# twenty minutes until a person noticed. The gates prove a build CAN serve; this
# proves it KEEPS serving through the first minutes of real traffic.
#
# Every 30 s it asks /api/health/tenants, which takes a connection from every
# organisation's own pool. A check FAILS when:
#   - nothing answers at all, or
#   - a pool refused a checkout ("exhausted", the 7 Dec failure), or
#   - every organisation failed (a broken connection path, the 12 Aug failure).
# One organisation's database being down while the rest answer is not a deploy
# problem, and neither a restart nor a rollback would cure it, so it is not a
# failure here (the outside watchers still raise it).
#
# Three failures in a row: restart the api containers, standby first so nginx
# keeps serving, and say so. Three more after that: roll back to the previous
# build with scripts/rollback.sh, which refuses on its own if the migrations in
# between were destructive, and say so. Either way an urgent email goes to the
# alert recipients. Set POST_DEPLOY_ROLLBACK=0 in the environment to stop at the
# restart.
#
# It stops early, doing nothing, when another deploy or a rollback changes the
# build that is current. Only one watch runs at a time.
set -uo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/ops/planned-work.sh
. scripts/ops/planned-work.sh 2>/dev/null || planned_work() { :; }

BUILD_SHA="${1:?build sha}"
PREVIOUS_SHA="${2:-unknown}"
STATE_DIR="${POST_DEPLOY_STATE_DIR:-./.deploy-state}"
URL="${POST_DEPLOY_WATCH_URL:-http://localhost:3000/api/health/tenants}"
INTERVAL="${POST_DEPLOY_WATCH_INTERVAL:-30}"
DURATION="${POST_DEPLOY_WATCH_SECONDS:-600}"
STRIKES="${POST_DEPLOY_WATCH_STRIKES:-3}"
# Counted in checks, not clock time, so a slow check cannot shorten the watch.
ROUNDS="${POST_DEPLOY_WATCH_ROUNDS:-$(( DURATION / (INTERVAL > 0 ? INTERVAL : 1) ))}"
ROLLBACK="${POST_DEPLOY_ROLLBACK:-1}"
# Commands, overridable so the test can run this without Docker or a server.
CURL="${POST_DEPLOY_CURL:-curl}"
COMPOSE="${POST_DEPLOY_COMPOSE:-docker compose}"
ROLLBACK_CMD="${POST_DEPLOY_ROLLBACK_CMD:-bash scripts/rollback.sh}"
HOST="$(hostname -s 2>/dev/null || hostname 2>/dev/null || echo server)"

mkdir -p "$STATE_DIR"
echo $$ > "$STATE_DIR/post-deploy-watch.pid"

say() { echo "$(date -u +%H:%M:%SZ) $*"; }

# Same email path as deploy.sh's announce: through the running api, the worker
# when the api is what is broken. Never fatal.
announce() {
  local text="$1" svc out
  say "announce: ${text%%$'\n'*}"
  for svc in api worker; do
    # shellcheck disable=SC2086
    out="$(printf '%s' "$text" | timeout 45 $COMPOSE exec -T "$svc" \
             node scripts/ops/announce.js --event deploy.failed 2>/dev/null || true)"
    case "$out" in *"announce: emailed"*) break ;; esac
  done
  return 0
}

still_current() {
  [ "$(cat "$STATE_DIR/current" 2>/dev/null || true)" = "$BUILD_SHA" ] &&
    [ "$(cat "$STATE_DIR/post-deploy-watch.pid" 2>/dev/null || true)" = "$$" ]
}

num() { printf '%s' "$1" | grep -oE "\"$2\":[0-9]+" | head -n 1 | cut -d: -f2; }

# Prints why a check failed, or nothing when it passed.
check() {
  local body code
  body="$($CURL -sS --max-time 15 -w '\n%{http_code}' "$URL" 2>/dev/null || true)"
  code="${body##*$'\n'}"
  body="${body%$'\n'*}"
  case "$code" in
    ''|000) echo "nothing answered"; return ;;
  esac
  local orgs failing exhausted
  orgs="$(num "$body" organisations)"
  failing="$(num "$body" failing)"
  exhausted="$(num "$body" exhausted)"
  if [ "${exhausted:-0}" -gt 0 ]; then echo "an organisation's connections ran out"; return; fi
  if [ "${orgs:-0}" -gt 0 ] && [ "${failing:-0}" -ge "${orgs:-0}" ]; then echo "no organisation could reach its database"; return; fi
  case "$code" in
    5??) case "$body" in *'"status":"failing"'*|*'"status":"unknown"'*) ;; *) echo "answered $code"; return ;; esac ;;
  esac
}

restart_api() {
  # A restart we start is planned work, not a fault (scripts/ops/planned-work.sh).
  planned_work start "restart after deploy ${BUILD_SHA:0:8}"
  # shellcheck disable=SC2086
  $COMPOSE restart api-standby && $COMPOSE restart api
  local rc=$?
  planned_work end
  return $rc
}

say "watching ${BUILD_SHA:0:8} for ${DURATION}s, every ${INTERVAL}s"
stage="watch" # watch → restarted → done
strikes=0
round=0
while [ "$round" -lt "$ROUNDS" ]; do
  round=$((round + 1))
  sleep "$INTERVAL"
  if ! still_current; then say "the current build changed; stopping"; exit 0; fi
  why="$(check)"
  if [ -z "$why" ]; then
    strikes=0
    continue
  fi
  strikes=$((strikes + 1))
  say "check failed ($strikes/$STRIKES): $why"
  [ "$strikes" -lt "$STRIKES" ] && continue
  strikes=0

  if [ "$stage" = "watch" ]; then
    stage="restarted"
    if restart_api; then
      announce "API RESTARTED automatically on ${HOST}: ${BUILD_SHA:0:8} stopped serving after the deploy (${why})
The api was restarted automatically. If it fails again in the next minutes it is rolled back to ${PREVIOUS_SHA:0:8}."
    else
      announce "API RESTART FAILED on ${HOST}: ${BUILD_SHA:0:8} stopped serving after the deploy (${why}) and could not be restarted."
    fi
    continue
  fi

  # Restarted already and still failing: the build is the problem.
  stage="done"
  if [ "$ROLLBACK" != "1" ] || [ "$PREVIOUS_SHA" = "unknown" ]; then
    announce "DEPLOY FAILED AFTER RESTART on ${HOST}: ${BUILD_SHA:0:8} still cannot serve (${why}). Automatic rollback is off. Roll back: bash scripts/rollback.sh ${PREVIOUS_SHA:0:8}"
    exit 1
  fi
  say "rolling back to ${PREVIOUS_SHA:0:8}"
  # shellcheck disable=SC2086
  if $ROLLBACK_CMD "$PREVIOUS_SHA"; then
    announce "Rollback ✓ ${HOST}: ${BUILD_SHA:0:8} still could not serve after a restart (${why}), so ${PREVIOUS_SHA:0:8} is serving again, automatically. The schema is still at ${BUILD_SHA:0:8}."
    exit 1
  fi
  announce "ROLLBACK FAILED on ${HOST}: ${BUILD_SHA:0:8} cannot serve (${why}) and the automatic rollback to ${PREVIOUS_SHA:0:8} stopped. A person is needed: see the rollback output in ${STATE_DIR}/post-deploy-watch.log"
  exit 1
done

if [ "$stage" = "restarted" ]; then
  announce "All clear on ${HOST}: ${BUILD_SHA:0:8} has served normally since the automatic restart."
fi
say "done: ${BUILD_SHA:0:8} served through its first $((DURATION / 60)) minutes"
exit 0
