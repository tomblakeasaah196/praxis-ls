#!/usr/bin/env bash
# Install ffmpeg on a CI runner, quickly, and never for longer than ~5 minutes.
#
#   bash scripts/ci/install-ffmpeg.sh <package-cache-dir>
#
# WHY. The step was `apt-get update && apt-get install ffmpeg` with no limit.
# GitHub's apt mirror hangs now and then, and on 3 Dec 2026 a main CI run sat
# in that step for 36 minutes until it was cancelled: no test ran, no deploy
# happened, and nothing said why.
#
# HOW.
#   1. Warm run: the .deb files a previous run downloaded are restored by
#      actions/cache (keyed by the runner image, so they match its libraries)
#      and installed with dpkg. No apt, no network.
#   2. Cold run, or the cached set does not install: apt with retries and
#      per-request timeouts, each command under `timeout`, tried twice. The
#      downloaded packages are copied into the cache directory for next time.
#
# Worst case is about 6 minutes (60 + 2 x 150 seconds); the workflow step also
# carries `timeout-minutes` as a backstop. A failure says which part failed.
set -euo pipefail

dir="${1:-$HOME/.cache/ffmpeg-debs}"

if command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg already present"
  ffmpeg -hide_banner -version | sed -n 1p
  exit 0
fi

APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=60)

if ls "$dir"/*.deb >/dev/null 2>&1; then
  echo "installing ffmpeg from $(ls "$dir"/*.deb | wc -l) cached packages"
  if timeout 60 sudo dpkg -i "$dir"/*.deb >/dev/null && command -v ffmpeg >/dev/null 2>&1; then
    ffmpeg -hide_banner -version | sed -n 1p
    exit 0
  fi
  echo "the cached packages did not install; falling back to apt"
fi

for attempt in 1 2; do
  if timeout 60 sudo apt-get "${APT_OPTS[@]}" update -qq \
     && timeout 90 sudo apt-get "${APT_OPTS[@]}" install -y -qq -f --no-install-recommends ffmpeg; then
    mkdir -p "$dir"
    cp /var/cache/apt/archives/*.deb "$dir"/ 2>/dev/null || true
    ffmpeg -hide_banner -version | sed -n 1p
    exit 0
  fi
  echo "apt attempt $attempt/2 failed or timed out"
done

echo "::error::could not install ffmpeg: apt failed or timed out twice (the mirror may be down)"
exit 1
