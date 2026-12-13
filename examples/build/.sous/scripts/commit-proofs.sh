#!/usr/bin/env bash
# Commits the proofs folder on the current branch: the scripts and evidence the verifiers wrote for
# the stage's gates. The lead step runs it at its handoff, and the lead runs it by hand before a fix
# ticket. The folder is the first argument, else the run's --proofs input, else proofs. It commits
# only that folder, and nothing when the folder is missing or unchanged.
set -euo pipefail

dir=${1:-${SOUS_INPUT_PROOFS:-proofs}}
if [ ! -d "$dir" ]; then
  echo "There is no folder $dir, so there are no proofs to commit."
  exit 0
fi
git add -A -- "$dir"
if git diff --cached --quiet -- "$dir"; then
  echo "The proofs in $dir have not changed, so there is nothing to commit."
  exit 0
fi
git commit -q --no-verify -m "The proofs of the stage's gates" -- "$dir"
echo "Committed the proofs in $dir: $(git rev-parse --short HEAD)"
