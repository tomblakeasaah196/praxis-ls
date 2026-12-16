#!/usr/bin/env bash
# The images our image builds start from, served from this repository's GHCR.
#
#   bash scripts/ci/base-images.sh ensure    CI's docker-build, Images (arm64)
#   bash scripts/ci/base-images.sh refresh   the Base images workflow
#
# WHY. On 16/12/2026 Docker Hub refused anonymous pulls from GitHub's shared
# runners, then mirror.gcr.io (its public cache) answered 429 for
# node:20-alpine too. Every PR's docker-build failed in seconds, and BuildKit
# does not fall back from a mirror that answers 429. Pulls from this
# repository's own GHCR, signed in with the job's GITHUB_TOKEN, are not under
# either limit.
#
# WHAT. Two images, each kept as ghcr.io/<owner>/praxis-ls-base:<name>-<tag>:
#   node      the Dockerfile's `ARG NODE_IMAGE=` default (node:20-alpine), read
#             from the Dockerfile so CI can never build on another base than a
#             local build would
#   buildkit  moby/buildkit:buildx-stable-1, what docker/setup-buildx-action runs
# Each copy is an index of exactly the platforms we build (linux/amd64,
# linux/arm64) made from the very manifests Docker Hub serves: the same
# per-platform digests, checked after every copy. The index records where it
# came from (org.opencontainers.image.base.name / .base.digest annotations).
#
#   ensure   use the GHCR copy, pinned by digest; copy it first only when it is
#            missing (never overwrites). Writes node=<ref> and buildkit=<ref> to
#            $GITHUB_OUTPUT and pulls the BuildKit image. If GHCR can neither
#            serve nor take a copy, falls back to the public name with a
#            warning, which is no worse than before.
#   refresh  copy the current upstream tag again, so a security fix in
#            node:20-alpine reaches our builds within a week.
#
# Every network call is tried three times, 10 s and then 30 s apart, unless the
# registry said "not found" or "denied": asking again would not change that.
# Needs docker buildx, and `docker login ghcr.io` done by the caller.
set -euo pipefail

MODE="${1:-}"
case "$MODE" in ensure|refresh) ;; *) echo "usage: base-images.sh ensure|refresh" >&2; exit 2 ;; esac

OWNER="${GITHUB_REPOSITORY_OWNER:?run inside GitHub Actions}"
REPO_URL="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:?run inside GitHub Actions}"
BASE="ghcr.io/${OWNER,,}/praxis-ls-base"
PLATFORMS=(linux/amd64 linux/arm64)
OUT="${GITHUB_OUTPUT:-/dev/null}"

node_src="$(sed -nE 's/^ARG NODE_IMAGE=([^[:space:]]+).*/\1/p' Dockerfile | head -1)"
[ -n "$node_src" ] || { echo "::error::the Dockerfile has no 'ARG NODE_IMAGE=' default"; exit 1; }
buildkit_src="moby/buildkit:buildx-stable-1"

# A refusal ("not found", "denied") is final: the command returns 2.
FINAL='not found|manifest unknown|denied|unauthorized|403 Forbidden'

# retry <what> <command...>: 0 done, 2 refused, 1 failed three times.
retry() {
  local what="$1" try=1 wait rc
  shift
  for wait in 10 30 -; do
    rc=0
    "$@" || rc=$?
    [ "$rc" = 0 ] && return 0
    [ "$rc" = 2 ] && { echo "$what: refused, not retrying"; return 2; }
    [ "$wait" = - ] && break
    echo "::warning::$what failed (try $try of 3), trying again in ${wait}s"
    sleep "$wait"
    try=$((try + 1))
  done
  echo "::warning::$what failed 3 times"
  return 1
}

# inspect <ref>: sets DIGEST (the index) and PLAT[<platform>] (its manifests).
declare -A PLAT
DIGEST=""
inspect() {
  local out
  out="$(docker buildx imagetools inspect "$1" 2>&1)" || {
    echo "$out" | tail -3
    grep -qiE "$FINAL" <<<"$out" && return 2
    return 1
  }
  DIGEST="$(awk '$1 == "Digest:" { print $2; exit }' <<<"$out")"
  PLAT=()
  local p d
  for p in "${PLATFORMS[@]}"; do
    # "Platform: linux/arm64/v8" counts as linux/arm64.
    d="$(awk -v want="$p" '
      $1 == "Name:" && $2 ~ /@sha256:/ { d = substr($2, index($2, "@") + 1) }
      $1 == "Platform:" && ($2 == want || index($2, want "/") == 1) { print d; exit }
    ' <<<"$out")"
    [ -n "$d" ] || { echo "$1 has no $p image"; return 1; }
    PLAT[$p]="$d"
  done
  [ -n "$DIGEST" ]
}

# push_index <docker buildx imagetools create args...>
push_index() {
  local out
  out="$(docker buildx imagetools create "$@" 2>&1)" && return 0
  echo "$out" | grep -E "ERROR" | tail -2
  grep -qiE "denied|unauthorized|403 Forbidden" <<<"$out" && return 2
  return 1
}

# copy <public name> <GHCR tag>: from mirror.gcr.io, else Docker Hub.
copy() {
  local src="$1" tag="$2" path upstream from rc
  path="${src%%:*}"
  [[ "$path" == */* ]] || path="library/$path"
  upstream="docker.io/$path:${src#*:}"
  for from in "mirror.gcr.io/$path" "docker.io/$path"; do
    retry "reading $from:${src#*:}" inspect "$from:${src#*:}" || continue
    local src_digest="$DIGEST" srcs=() p
    declare -A want=()
    for p in "${PLATFORMS[@]}"; do
      srcs+=("$from@${PLAT[$p]}")
      want[$p]="${PLAT[$p]}"
    done
    rc=0
    retry "copying $from:${src#*:} to $BASE:$tag" \
      push_index --tag "$BASE:$tag" \
        --annotation "index:org.opencontainers.image.source=$REPO_URL" \
        --annotation "index:org.opencontainers.image.base.name=$upstream" \
        --annotation "index:org.opencontainers.image.base.digest=$src_digest" \
        "${srcs[@]}" || rc=$?
    # GHCR refused the write (a token that may only read): no other source helps.
    [ "$rc" = 2 ] && return 1
    [ "$rc" = 0 ] || continue
    retry "reading the copy $BASE:$tag" inspect "$BASE:$tag" || return 1
    for p in "${PLATFORMS[@]}"; do
      if [ "${PLAT[$p]}" != "${want[$p]}" ]; then
        echo "::error::$BASE:$tag $p is ${PLAT[$p]}, upstream is ${want[$p]}"
        return 1
      fi
    done
    echo "copied $upstream ($src_digest, from $from) to $BASE:$tag"
    return 0
  done
  return 1
}

# tag_for <public name>: node:20-alpine -> node-20-alpine
tag_for() { local n="${1%%:*}"; echo "${n##*/}-${1#*:}"; }

# resolve <output name> <public name> <fallback>
resolve() {
  local name="$1" src="$2" fallback="$3" tag ref=""
  tag="$(tag_for "$src")"
  if [ "$MODE" = refresh ]; then
    copy "$src" "$tag" || { echo "::error::could not refresh $BASE:$tag from $src"; return 1; }
  elif ! retry "reading $BASE:$tag" inspect "$BASE:$tag"; then
    echo "$BASE:$tag is not there yet (or GHCR is down): copying it"
    copy "$src" "$tag" || true
  fi
  if inspect "$BASE:$tag"; then
    ref="$BASE@$DIGEST"
    echo "$name: $ref  (linux/amd64 ${PLAT[linux/amd64]}, linux/arm64 ${PLAT[linux/arm64]})"
  else
    ref="$fallback"
    echo "::warning::$name: GHCR has no copy of $src and none could be made; using $fallback"
  fi
  echo "$name=$ref" >>"$OUT"
  RESOLVED="$ref"
}

RESOLVED=""
resolve node "$node_src" "$node_src"
resolve buildkit "$buildkit_src" "mirror.gcr.io/$buildkit_src"

if [ "$MODE" = ensure ]; then
  # So docker/setup-buildx-action finds BuildKit here rather than pulling it.
  retry "pulling $RESOLVED" docker pull -q "$RESOLVED"
fi
