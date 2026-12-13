#!/usr/bin/env bash
# The handoff script of the write-tests step: it locks the ticket's tests. The first time, it
# commits every change, the tests and their fixtures, and the ref refs/worktree/sous/tests/<run>
# names that commit. A later time, it adds two things to that commit: the locked files as they are
# now, and the files the test writer staged with git add. The implement step never commits, so the
# tests' commit stays the branch's last. checks.sh refuses a change to its files.
set -euo pipefail
export GIT_LITERAL_PATHSPECS=1

# An agent's shell has SOUS_RUN_ID too, but only a script that sous runs has SOUS_OUT.
if [ -z "${SOUS_OUT:-}" ]; then
  echo "Only sous runs this script."
  exit 1
fi

ref="refs/worktree/sous/tests/${SOUS_RUN_ID:?sous sets SOUS_RUN_ID}"
if lock=$(git rev-parse -q --verify "$ref^{commit}"); then
  if [ "$(git rev-parse HEAD)" != "$lock" ]; then
    echo "The branch has commits after the tests' commit $lock. Only the tests' commit may change."
    echo "Undo the commits and keep their files with: git reset --soft $lock"
    exit 1
  fi
  git diff-tree --root -r -z --no-commit-id --name-only "$lock" | xargs -0 git add -A --
  if git diff --cached --quiet; then
    echo "The locked tests have not changed."
  else
    git commit -q --no-verify --amend --no-edit
    echo "Locked the tests again in $(git rev-parse --short HEAD)."
  fi
else
  git add -A
  if git diff --cached --quiet; then
    echo "There is nothing to lock. Write the ticket's tests, then hand off."
    exit 1
  fi
  git commit -q --no-verify -m "Tests for ${SOUS_INPUT_TICKET:-the ticket}"
  echo "Locked the tests in $(git rev-parse --short HEAD)."
fi
git update-ref "$ref" HEAD
echo "The locked files:"
git -c core.quotePath=false diff-tree --root -r --no-commit-id --name-only HEAD | sed 's/^/  /'
