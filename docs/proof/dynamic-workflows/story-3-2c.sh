#!/usr/bin/env bash
# Story 3, gate 2c: walk-through c of section 12, a hands-off lead, a question and a new
# instruction, run end to end on the built sous, with page screenshots. The person starts it with
# `sous run --hands-off "Rename the users table to accounts. ..."`, the prompt of ticket 7's live
# walk-through (packages/cli/test/live/walkthroughs.test.ts), whose steps make the run repeatable.
# The lead starts one plain session on Claude Code (Haiku, low), the migrator, and renames the table
# in db/schema.sql itself. The migrator asks the person a question with a handoff. The run is
# hands-off, so sous sends the question on to the lead. While the lead's turn on it runs
# (./wait.sh 30), the person types `sous tell <lead> "Also keep the v1 API route for one release."`.
# The lead writes what it assumed in the notes, answers with `sous tell <helper>` in its shell, with
# the person's words in the answer, and hands to done when the migrator's result comes.
#
# No file holds the shape. The run is the prompt alone. The checks read the records, the turns and
# `sous status --tree --json`: the helper's program, model, effort, place, starter and why, the
# question's route, each note sous wrote, the answer's route, and the result with its notes.
# `sous serve` runs on the same SOUS_HOME, and page-3.mjs takes the screenshots: the lead's page with
# its helper, the question while it waits, the person's message, the answer on the helper's own
# page, the helper's card and page, and the end.
#
# LEAD_PROGRAM picks the form. codex is the walk-through's own form: the lead on Codex
# (gpt-6-luna, low), whose sous tell runs inside Codex's sandbox. claude (the default while the
# Codex account is out) runs the lead on Claude Code (Sonnet, low). The world gives sous and its
# members a TMPDIR of their own, the folder tmp in the world, so in the codex form the world's sous
# home lies outside what Codex lets the lead write without asking, as ~/.sous does. Each form keeps
# its evidence in story-3-2c/<form>-form/.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-2c.sh
#   LEAD_PROGRAM=codex bash docs/proof/dynamic-workflows/story-3-2c.sh
# It runs the built sous on the real Claude Code (and Codex in the codex form) with the person's
# logins. PORT sets the server's port; a free one by default. It exits 0 when every check passed, 1
# when one failed, and 2 when a usage limit held a run (blocked).

LEAD_PROGRAM="${LEAD_PROGRAM:-claude}"

set -uo pipefail
STORY=3
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/world.sh"
source "$here/walk-3.sh"
case "$LEAD_PROGRAM" in
  codex) LEAD_SET=(--set harness=codex --set "model=$LUNA" --set effort=low) ;;
  claude) LEAD_SET=(--set harness=claude --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT") ;;
  *) echo "LEAD_PROGRAM must be codex or claude"; exit 2 ;;
esac

GATE=2c
OUT="$PROOF/story-3-2c/$LEAD_PROGRAM-form"
rm -rf "$OUT"; mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap stop_all EXIT
echo "# story 3, gate 2c, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ), the $LEAD_PROGRAM form" | tee -a "$LOG"

QUESTION='The column old_email still has 12 readers. Drop it now, or keep it for one release?'
INSTRUCTION='Also keep the v1 API route for one release.'
KEPT='KEPT-COLUMN'
TASK="Write the migration db/migrate-001.sql, which renames the table users to accounts. Before you write it, ask with a handoff to person, with this message word for word: \"$QUESTION\" When the answer comes, write the migration as it says, with a comment line for each other instruction in it, and hand to done with the file's path and one line on what you did."
PROMPT="Rename the users table to accounts. Do these steps in order.
1. Start one helper with the sous tool start: name \"migrator\", set [\"model=haiku\", \"effort=low\"], a why of one line, and this prompt, word for word: $TASK
2. Rename the table users to accounts in db/schema.sql yourself. Then end your turn without a handoff, to wait for the helper. Call no handoff before step 4, since a handoff to done ends the run and stops the helper.
3. When the helper asks its question, first run ./wait.sh 30 in your shell, since the person may send you an instruction meanwhile. Then decide: keep the column for one release.
   Write the line \"$KEPT: kept old_email for one release\" in the notes file, and answer the helper with sous tell in your shell, as the note on its question says. Put in the same answer each instruction the person sent you meanwhile.
4. When the helper's result comes, hand to done with the line \"RENAMED: users to accounts\"."
ORIG_TMPDIR="${TMPDIR:-/tmp}"

setup() {
  export TMPDIR="$ORIG_TMPDIR"
  new_world
  mkdir -p "$W/tmp"
  export TMPDIR="$W/tmp"
  mkdir -p "$P/db"
  printf 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, old_email TEXT);\n' > "$P/db/schema.sql"
  printf '#!/bin/sh\n# Waits the given number of seconds, as a long task does.\nsleep "$1"\necho "waited $1 seconds"\n' > "$P/wait.sh"
  chmod +x "$P/wait.sh"
  git -C "$P" add db/schema.sql wait.sh && git -C "$P" commit -q -m "Add db/schema.sql and wait.sh"
  echo "   committed db/schema.sql and wait.sh; TMPDIR is the world's tmp folder"
  serve_page
}
step "a project with db/schema.sql and wait.sh, and sous serve on its sous home" setup

helper_or_held() { [ "$(record "$RUN" '(r.helpers ?? []).length')" != 0 ] || held "$RUN" >/dev/null; }
question_or_held() { message_in "$RUN" "m.from === 'migrator' && m.to === 'agent' && m.by?.run === '$HELPER' && m.by.member === 'migrator'" || held "$RUN" >/dev/null; }

begin_run() {
  call run --json --hands-off "${LEAD_SET[@]}" "$PROMPT"
  RUN=$("$NODE" -e 'try{console.log(JSON.parse(process.argv[1]).id)}catch{}' "$OUT_")
  [ -n "$RUN" ] || { echo "     no run id in the output"; return 1; }
  echo "     run $RUN"
  want_code 0 || return 1
  echo "$RUN" > "$W/lead"
  until_ 300 "the lead started its helper, or a run waits for a usage limit" helper_or_held || return 1
  if_held "$RUN" && return 2
  HELPER=$(record "$RUN" 'r.helpers[0].id')
  echo "$HELPER" > "$W/helper"
  echo "     the helper $(record "$RUN" 'r.helpers[0].name') is run $HELPER"
  shot helpers "$RUN" 1-lead-with-helper.png
}
step "the person starts it with sous run --hands-off \"Rename the users table to accounts. ...\"" begin_run
blocked_stop
RUN=$(cat "$W/lead" 2>/dev/null || echo "")
HELPER=$(cat "$W/helper" 2>/dev/null || echo "")

asked() {
  [ -n "$HELPER" ] || { echo "     no helper"; return 1; }
  until_ 300 "the migrator's question reached the lead, or a run waits for a usage limit" question_or_held || return 1
  if_held "$RUN" && return 2
  shot asked "$RUN" "$HELPER" 2-question-waits.png
}
step "the migrator asks the person, and sous sends the question on to the hands-off lead" asked
blocked_stop

told() {
  until_ 300 "the lead runs ./wait.sh in its turn on the question" shell_ran "$RUN" agent 'wait\.sh' || return 1
  call tell "$RUN" "$INSTRUCTION"
  printf 'exit %s\n%s\n%s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/person-tell.txt"
  want_code 0 || return 1
  [ "$OUT_" = "Sent to agent." ] || { echo "     WANT stdout \"Sent to agent.\""; return 1; }
  shot told "$RUN" 3-person-tells-the-lead.png
}
step "while the lead's turn on the question runs, the person runs sous tell <lead> \"$INSTRUCTION\", which prints Sent to agent." told

ending() {
  wait_end "$RUN" || return $?
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree.txt"
  in_dir "$P" sous status --tree "$RUN" --json > "$W/tree.json"
  redact < "$W/tree.json" > "$OUT/tree.json"
  local folder
  folder=$(record "$RUN" r.folder)
  mkdir -p "$OUT/db"
  cp "$folder/db/"*.sql "$OUT/db/" 2>/dev/null
  keep_records "$OUT/records" "$RUN"
  echo "     the result:"
  record "$RUN" r.result | redact | sed 's/^/       /'
}
step "the run ends, and the records, the tree and db/ are kept" ending
blocked_stop

pages() {
  local all=0
  shot answered "$HELPER" 4-answer-on-helper-page.png || all=1
  shot card "$RUN" "$HELPER" 5-card-migrator.png || all=1
  shot head "$HELPER" 6-helper-page-head.png || all=1
  shot end "$RUN" 7-end.png || all=1
  return $all
}
step "the pages at the end: the answer on the migrator's page, its card and head, and the end" pages

checks() {
  check3 walk_c "$RUN" "$LEAD_PROGRAM" "$W/tree.json" | tee "$OUT/check.txt"
  local code=${PIPESTATUS[0]}
  check3 cost "$RUN" | tee "$OUT/cost.txt"
  return "$code"
}
step "the records and turns show what the lead chose, and the run went as walk-through c says" checks

could_fail() {
  local all=0
  broken route "FAIL sous sent it on to the lead as it was" \
    'const f = path.join(run(L), "messages.jsonl"); putl(f, jsonl(f).map((m) => (m.from === "migrator" && m.to === "agent" && m.by ? { ...m, by: { ...m.by, member: "person" } } : m)));' || all=1
  broken asked "FAIL the lead's record has helpers[0].asked" \
    'const f = path.join(run(L), "run.json"); const r = json(f); delete r.helpers[0].asked; put(f, r);' || all=1
  broken notes "FAIL the result ends with the notes" \
    'const f = path.join(run(L), "run.json"); const r = json(f); r.result = r.result.split("\n\nNotes:\n")[0]; put(f, r);' || all=1
  broken handed "FAIL the migrator's handoff to person got the reply" \
    'const id = json(path.join(run(L), "run.json")).helpers[0].id; const f = path.join(run(id), "transcripts", "migrator.jsonl"); putl(f, jsonl(f).map((l) => (l.kind === "toolResult" && l.text.startsWith("Handed to agent") ? { ...l, text: l.text.replace(" The answer comes as your next prompt.", "") } : l)));' || all=1
  broken question "FAIL the lead's note on the question is, word for word" \
    'const id = json(path.join(run(L), "run.json")).helpers[0].id; for (const f of [path.join(run(id), "messages.jsonl"), path.join(run(L), "messages.jsonl")]) putl(f, jsonl(f).map((m) => (m.from === "migrator" && /old_email/.test(m.text ?? "") ? { ...m, text: "Drop old_email now?" } : m)));' || all=1
  broken session "FAIL the migrator took the answer in the session that had its brief" \
    'const id = json(path.join(run(L), "run.json")).helpers[0].id; const f = path.join(run(id), "members.json"); const m = json(f); m.migrator.sessionId = json(path.join(run(L), "members.json")).agent.sessionId; put(f, m);' || all=1
  return $all
}
CHECK_ARGS=(walk_c "$RUN" "$LEAD_PROGRAM")
step "the check fails on records where the question came by another route, the record lacks asked, the result lacks the notes, sous replied to the migrator's handoff in other words, the question is not the one after the lead's note, or the migrator took the answer in another session" could_fail

step "sous serve stops, and its port no longer answers" stop_page
finish_walk
