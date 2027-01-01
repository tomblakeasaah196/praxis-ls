#!/bin/bash
S=/tmp/claude-0/s/128431195343/scratchpad; n=$1; shift
while [ $n != 0 ] && ! grep -aq "^EXIT" $S/trial/getting-started.log 2>/dev/null; do sleep 1; done
for c in "$@"; do bash $S/sh.sh $c --chapter $c --stale --no-prepare; done; echo done > $S/trial/shard$n.done
