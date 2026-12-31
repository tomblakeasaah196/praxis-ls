#!/usr/bin/env bash
# Download the images of a compose file's services, one at a time, and try a
# failed download again (doc/OPS_ADMIN_CONSOLE.md, "Deploying the ops server").
#
#   bash pull-images.sh <compose file> <service>...
#
# WHY. Docker sometimes loses a download it has just started ("unable to lease
# content: lease does not exist: not found"). The same download works a little
# later, but the deploy tried once, so the run ended red (runs 525, 537, 566
# and 569). Each time the live copy's agent had restarted seconds before and was
# swapping the app's image, which is the likely cause, not a proven one: most
# green runs overlapped with that too.
#
# It hides nothing: what Docker says is printed on every try, and a download
# that fails on the last one (a wrong name, no network, no disk) exits 1 there.
set -euo pipefail

FILE="${1:?usage: pull-images.sh <compose file> <service>...}"
shift
# 4 tries, with 5, 10 and 20 seconds in between.
TRIES=4

for service in "$@"; do
  try=1
  pause=5
  until docker compose -f "$FILE" pull --quiet "$service"; do
    if [ "$try" -ge "$TRIES" ]; then
      echo "!! the image for $service did not download in $TRIES tries; Docker's own words are above" >&2
      exit 1
    fi
    echo "the image for $service did not download (try $try of $TRIES); trying again in $pause seconds" >&2
    sleep "$pause"
    try=$((try + 1))
    pause=$((pause * 2))
  done
done
