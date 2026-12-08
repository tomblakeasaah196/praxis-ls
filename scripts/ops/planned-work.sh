# shellcheck shell=bash
# Announce planned work to the monitor (audit of 08/12/2026: "Planned work
# goes to Monitoring only"). Sourced by scripts/deploy.sh, scripts/rollback.sh
# and scripts/ops/post-deploy-watch.sh around a roll or a restart:
#
#   planned_work start "deploy abcd1234"   nginx 502s and restarts from now are planned
#   planned_work end                       ...until now
#
# The worker reads data/monitoring/planned-work.json each minute
# (src/services/platform/edge-watch.service.js). A start with no end counts for
# 20 minutes at most, so a script that died mid-roll cannot hide what follows.
# Never fatal: a monitor marker must not fail a deploy.
planned_work() {
  local file="${PLANNED_WORK_FILE:-./data/monitoring/planned-work.json}" now
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  mkdir -p "$(dirname "$file")" 2>/dev/null || return 0
  case "$1" in
    start)
      printf '{"from":"%s","what":"%s"}\n' "$now" "$(printf '%s' "${2:-planned work}" | tr -d '\042\134')" > "$file" 2>/dev/null || true ;;
    end)
      if [ -f "$file" ]; then
        sed -i "s/}\$/,\"to\":\"$now\"}/" "$file" 2>/dev/null || true
      fi ;;
  esac
  return 0
}
