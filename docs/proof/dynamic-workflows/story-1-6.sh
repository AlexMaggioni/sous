#!/usr/bin/env bash
# Story 1, gate 6: the page. `sous serve` on the world's SOUS_HOME shows each council helper's
# harness, model, effort, why, kind, folder and branch on its card, and "Started by <member> in run
# <id>: <why>" on a helper's run head. A team on the fly shows "made for this run" with no link. A
# run started from the Start form with "This folder" has `place: "folder"` in its record.
#
# Run from the repository root, after `pnpm install`, `pnpm build` and, once,
# `pnpm --filter @sous-run/cli exec playwright install chromium`:
#   bash docs/proof/dynamic-workflows/story-1-6.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). The leads run on Sonnet at low effort, the helpers
# on haiku at low effort, sonnet at medium effort, or gpt-6-luna at low effort. The server listens
# on $PORT, else a free port, and stops by its pid. page.mjs drives Chromium. Output goes to the
# terminal and to docs/proof/dynamic-workflows/story-1-6/run.log, with the screenshots beside it.
# It exits non-zero when a check fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 6

SERVE_PID=""
stop_all() {
  [ -n "$SERVE_PID" ] && kill -TERM "$SERVE_PID" 2>/dev/null
  drop_worlds
}
trap stop_all EXIT

COUNCIL="Hold a council on this design question: a small command-line tool keeps a cache of HTTP responses on disk. Should entries expire by time, by size, or both, and how does a second process that runs at the same time see the same cache? I want three proposals from three helpers that work at the same time, on two harnesses, Claude Code and Codex, with different models and efforts. Start them with your start tool as plain sessions, each with a set and a why. Use only these settings: on Claude Code, haiku at low effort or sonnet at medium effort; on Codex, $LUNA at low effort. Tell each helper to answer in at most ten lines, to read no files and run no commands, and to hand to done with its proposal. Then end your turn without a handoff to wait for them. When all three have answered, hand to done with the proposal you pick and why, and name each helper with the harness, model and effort it ran on."

FLY="Make a small team for this task and run it as your helper. The task: a member named writer writes notes.txt with three short lines about caching, commits it with git, and hands to a member named checker, which counts the lines of notes.txt and hands to done with the count. Write the team as a sous workflow file (YAML frontmatter with a team of members and each member's to list, then the brief) in a new folder you make with mktemp -d, not in .sous/workflows. Put each member on Claude Code with model haiku and effort low in the file. Run sous check with the file's path in your shell, and fix the file until sous check says it is fine. Then start it with your start tool, with the file's path as the name, place worktree, and a why. End your turn without a handoff to wait for its result, then hand to done with the result."

# Starts a lead with no wait, and sets STARTED_RUN to its run id.
start_lead() {
  call run --json --hands-off --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT" "$1"
  want_code 0 || return 1
  STARTED_RUN=$(last_run)
}

leads() {
  new_world
  start_lead "$COUNCIL" || return 1
  COUNCIL_RUN=$STARTED_RUN
  start_lead "$FLY" || return 1
  FLY_RUN=$STARTED_RUN
  echo "     the council's lead is run $COUNCIL_RUN, the team on the fly's lead is run $FLY_RUN"
  call wait "$COUNCIL_RUN" --timeout 900
  want_code 0 || return 1
  call wait "$FLY_RUN" --timeout 900
  want_code 0 || return 1
  keep_records "$OUT/records" "$COUNCIL_RUN"
  keep_records "$OUT/records" "$FLY_RUN"
}
step "two leads on Sonnet: a council of three helpers, and a team on the fly in a worktree" leads

checks() {
  local failed_=0
  check council "$COUNCIL_RUN" || failed_=1
  eval "$(check flyStart "$FLY_RUN" | grep '^FILE=')"
  check fly "$FLY_RUN" "$FILE" before || failed_=1
  FLY_HELPER=$(record "$FLY_RUN" 'r.helpers[0].id')
  echo "     the team on the fly's helper is run $FLY_HELPER, place $(record "$FLY_HELPER" 'r.place'), branch $(record "$FLY_HELPER" 'r.branch')"
  [ "$(record "$FLY_HELPER" 'r.place')" = worktree ] && [ "$(record "$FLY_HELPER" 'r.branch')" = "sous/$FLY_HELPER" ] || { echo "     FAIL the team on the fly does not work in a worktree on sous/$FLY_HELPER"; failed_=1; }
  return $failed_
}
step "the runs' records: the council as gate 2 checks it, and the team on the fly in its own worktree" checks

serve() {
  # A project workflow for the Start form, written after the leads ended, whose place line says worktree.
  mkdir -p "$P/.sous/workflows"
  cat > "$P/.sous/workflows/hello.md" <<'MD'
---
description: Says hello once
place: worktree
team:
  greeter:
    harness: claude
    model: haiku
    effort: low
    to: [done]
---
Hand to done with the one word hello. Read no files and run no commands.
MD
  local unset=() name
  for name in "${DROPPED[@]}"; do unset+=(-u "$name"); done
  SERVE_PORT=${PORT:-$("$NODE" -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}
  (cd "$P" && exec env "${unset[@]}" SOUS_HOME="$H" PATH="$W/bin:$PATH" "$NODE" "$CLI" serve --port "$SERVE_PORT" --no-open) > "$W/serve.log" 2>&1 &
  SERVE_PID=$!
  echo "   \$ sous serve --port $SERVE_PORT --no-open   (pid $SERVE_PID, in the project)"
  until_ 30 "the server answers on port $SERVE_PORT" curl -sf "http://127.0.0.1:$SERVE_PORT/api/home" || { redact < "$W/serve.log"; return 1; }
}
step "sous serve --no-open on a free port, on the world's sous home" serve

page_() {
  local out
  out=$("$NODE" "$PROOF/page.mjs" "http://127.0.0.1:$SERVE_PORT" "$H" "$OUT" "$COUNCIL_RUN" "$FLY_RUN" hello 2>&1)
  local code=$?
  echo "$out" | grep -v '^STARTED=' | redact
  STARTED=$(echo "$out" | sed -n 's/^STARTED=//p')
  echo "     page.mjs exited $code; the screenshots are story-1-6/*.png"
  return $code
}
step "the page: the council's cards, a helper's head, the team on the fly, and Start in This folder" page_

start_record() {
  [ -n "${STARTED:-}" ] || { echo "     the form started no run"; return 1; }
  local place folder branch
  place=$(record "$STARTED" 'r.place'); folder=$(record "$STARTED" 'r.folder'); branch=$(record "$STARTED" 'r.branch ?? "none"')
  echo "     run $STARTED: place $place, folder $folder, branch $branch, workflow $(record "$STARTED" 'r.workflow.name')" | redact
  call wait "$STARTED" --timeout 300
  [ "$CODE_" = 0 ] || call stop "$STARTED"
  keep_records "$OUT/records" "$STARTED"
  [ "$place" = folder ] && [ "$folder" = "$P" ] && [ "$branch" = none ] || { echo "     FAIL the record does not have place folder in the project's own folder"; return 1; }
  echo "     ok   the record has place \"folder\" and works in the project folder, though hello.md says place: worktree"
}
step "the run the form started has place \"folder\" in its record" start_record

stop_server() {
  kill -TERM "$SERVE_PID" && echo "     stopped the server, pid $SERVE_PID"
  local i
  for i in 1 2 3 4 5; do kill -0 "$SERVE_PID" 2>/dev/null || break; sleep 1; done
  kill -0 "$SERVE_PID" 2>/dev/null && { echo "     the server still runs"; return 1; }
  SERVE_PID=""
  curl -sf "http://127.0.0.1:$SERVE_PORT/api/home" >/dev/null && { echo "     the port still answers"; return 1; }
  echo "     the port no longer answers"
}
step "stop the server by its pid" stop_server

finish
