#!/bin/bash
# sh.sh <log> flags...  (in the shots worktree)
S=/tmp/claude-0/s/128431195343/scratchpad; L=$S/trial/$1.log; shift; mkdir -p $S/trial
cd /home/user/praxis-ls/.claude/worktrees/shots; export GUIDE_DEBUG=$S/dbg
bash scripts/guide/practice-copy.sh shots "$@" >> $L 2>&1; echo "EXIT $?" >> $L
