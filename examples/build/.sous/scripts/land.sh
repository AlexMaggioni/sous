#!/usr/bin/env bash
# Lands one ticket on the current branch, the run's: rebases the ticket's branch, in the ticket's
# worktree, on the current HEAD, then moves the current branch to it with a fast-forward merge. The
# lead runs it in the run's folder, with the ticket's worktree as its argument. A conflict leaves
# the ticket's branch as it was, and the script fails with the commit to rebase on.
set -euo pipefail

if [ -z "${1:-}" ]; then
  echo "Name the ticket's worktree: .sous/scripts/land.sh <folder>"
  exit 1
fi
tree=$1
main=$(git rev-parse HEAD)
branch=$(git -C "$tree" rev-parse --abbrev-ref HEAD)
if [ -n "$(git -C "$tree" status --porcelain)" ]; then
  echo "The ticket's worktree $tree has changes that are not committed, so it did not land."
  exit 1
fi
if ! git -C "$tree" rebase -q "$main" >/dev/null 2>&1; then
  git -C "$tree" rebase --abort
  echo "The branch $branch does not rebase on $main without a conflict, so it did not land."
  echo "Rebase it in $tree with: git rebase $main"
  exit 1
fi
git merge -q --ff-only "$branch"
echo "Landed $branch: $(git log -1 --format='%h %s')"
