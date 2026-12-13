#!/usr/bin/env bash
# Story 1, gate 4: a team on the fly. The lead writes a workflow file in a temp folder outside
# `.sous/workflows`, runs `sous check <path>` from its shell (exit 0), then `start` with that path.
# The helper's record holds the team, and a later `sous resume` of the tree brings it back after the
# temp file is deleted.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-1-4.sh
# It runs the built sous on the real Claude Code with the person's login, in a scratch git project
# with its own SOUS_HOME (world.sh). The lead runs on Sonnet at low effort, and the team's members on
# haiku at low effort. The project commits wait.sh, which the team's first member runs for 60
# seconds, so the script can stop the tree while the helper works. Then it deletes the file, resumes
# the tree, and waits for the end. Output goes to the terminal and to story-1-4/run.log. It exits
# non-zero when a check fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 4

PROMPT="Make a small team for this task and run it as your helper. The task: a member named writer first runs ./wait.sh 60 in its shell, which stands for a long job, then writes notes.txt with three short lines about caching and hands to a member named checker, which counts the lines of notes.txt and hands to done with the count. Write the team as a sous workflow file (YAML frontmatter with a team of members and each member's to list, then the brief) in a new folder you make with mktemp -d, not in .sous/workflows. Put each member on Claude Code with model haiku and effort low in the file. Run sous check with the file's path in your shell, and fix the file until sous check says it is fine. Then start it with your start tool, with the file's path as the name and a why. End your turn without a handoff to wait for its result, then hand to done with the result."

started() {
  new_world
  printf '#!/bin/sh\n# Waits the given number of seconds, as a long job does.\nsleep "$1"\necho "waited $1 seconds"\n' > "$P/wait.sh"
  chmod +x "$P/wait.sh"
  git -C "$P" add wait.sh && git -C "$P" commit -q -m "Add wait.sh"
  call run --json --hands-off --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT" "$PROMPT"
  want_code 0 || return 1
  RUN=$(last_run)
  echo "     run $RUN"
  until_ 420 "the lead started a helper from a file, and its writer runs wait.sh" writer_waits || return 1
  eval "$(check flyStart "$RUN" | grep '^FILE=')"
  HELPER=$(record "$RUN" 'r.helpers[0].id')
  echo "     the lead's file: $FILE; the helper: run $HELPER"
  cp "$FILE" "$OUT/team-on-the-fly.md"
  echo "     the file, as the lead wrote it, is story-1-4/team-on-the-fly.md:"
  sed 's/^/       /' "$FILE"
}
writer_waits() {
  local h; h=$(record "$RUN" 'r.helpers?.[0]?.id ?? ""' 2>/dev/null)
  [ -n "$h" ] && [ -f "$H/runs/$h/transcripts/writer.jsonl" ] && grep -q 'wait.sh' "$H/runs/$h/transcripts/writer.jsonl"
}
step "a lead on Sonnet writes a team in a temp folder, checks it and starts it" started

before() { check fly "$RUN" "$FILE" before; }
step "the lead ran sous check on its file, which said fine, then started it; the helper's record holds the team" before

stop_delete_resume() {
  call stop "$RUN"
  want_code 0 || return 1
  echo "     lead: $(record "$RUN" r.status), helper: $(record "$HELPER" r.status)"
  [ "$(record "$HELPER" r.status)" = stopped ] || { echo "     WANT the helper stopped"; return 1; }
  rm -f "$FILE"
  [ ! -e "$FILE" ] && echo "     deleted $FILE"
  RESUMED_AT=$(date +%s)
  call resume "$RUN"
  want_code 0 || return 1
  echo "$OUT_" | grep -q "Its helper .*run $HELPER, goes on." || { echo "     WANT the resume to bring back run $HELPER"; return 1; }
  call wait "$RUN" --timeout 540
  want_code 0 || return 1
  keep_records "$OUT/records" "$RUN"
}
step "sous stop of the tree while the writer waits, the file deleted, sous resume of the tree, sous wait" stop_delete_resume

after() { check fly "$RUN" "$FILE" after "$RESUMED_AT"; }
step "after the resume the helper's team came from its record and ran to done" after

finish
