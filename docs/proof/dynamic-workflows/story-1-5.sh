#!/usr/bin/env bash
# Story 1, gate 5: best of three. The lead starts three helpers with `place: "worktree"` on one
# small coding task, waits, compares, and runs `git merge sous/<id>` of one branch in its own folder.
# The scratch project's git log shows the merge, and the other two branches are left unmerged.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-1-5.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). The lead runs with --place folder, so its own folder
# is the project's checkout of main, on Sonnet at low effort. Its prompt names the settings the
# helpers may use, one helper on each. It does this RUNS times (3 by default), each in a world of
# its own, since a Codex helper commits through an escalated request that Codex's auto_review
# judges each time. Output goes to the terminal and to story-1-5/run.log, and each run's records and
# git log to story-1-5/run-<n>/. It exits non-zero when a check of any run fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 5

PROMPT="Run best of three on this small coding task: add a file slug.js to this project that exports a function slug(text), which lowercases the text, turns each run of characters other than letters and digits into one dash, and trims dashes from both ends, and a test file slug.test.js that checks three cases with node:assert and passes with node slug.test.js. Start three helpers with your start tool, each with place worktree so each works on a branch of its own, and each with a set and a why. Use these settings, one helper on each: Claude Code haiku at low effort, Claude Code sonnet at low effort, and Codex $LUNA at low effort. Tell each helper to commit its work on its branch before it hands to done. End your turn without a handoff to wait for all three. Then compare their branches from your own folder with git, run each one's test, pick the best, and merge only that branch into your checkout with git merge sous/<its run id>. Leave the other two branches unmerged. Hand to done with the branch you merged and why."

best() {
  new_world
  BASE=$(git -C "$P" rev-parse HEAD)
  echo "     the project's main is at $BASE"
  lead 1200 --place folder "$PROMPT" || return 1
  keep_records "$OUT/run-$N/records" "$RUN"
  git -C "$P" log --oneline --graph --all > "$OUT/run-$N/git-log.txt"
  echo "     git log --all of the project is story-1-5/run-$N/git-log.txt:"
  sed 's/^/       /' "$OUT/run-$N/git-log.txt"
}
checks() { check best "$RUN" "$BASE"; }

for N in $(seq 1 "${RUNS:-3}"); do
  mkdir -p "$OUT/run-$N"
  RUN=""
  step "run $N: a lead on Sonnet in the project's folder runs best of three in worktrees" best
  [ -n "$RUN" ] && step "run $N: three helpers in worktrees on branches of their own, each Codex helper's commit on its branch, one merged into main by the lead, two left" checks
done

finish
