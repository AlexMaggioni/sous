#!/usr/bin/env bash
# Story 2, gate 5: the page's stop. A lead on Claude Code (Sonnet, low), a one-member team named
# lead with the person in the run, starts two helpers: one on Claude Code (Haiku, low) that must
# ask its starter for a word only the person knows, so the lead asks the person, and one on Codex
# (gpt-6-luna, low) with a long task. While the question waits, `sous serve --port <free port>
# --no-open` runs on the same SOUS_HOME. page-2.mjs takes a screenshot of the asking helper's card
# ("Asked lead:" with its question), opens the Codex helper's own page, where its solo card reads
# "a plain Codex session" and its brief is headed "lead to", not "You to", and stops that helper
# with the Stop on that page, the page's stop button (5.8). The checks read the records: the
# starter got the same message as `sous stop <helper>` sends from the terminal. Then the person
# answers the lead and the tree ends. The server is stopped by its pid.
#
# Run from the repository root, after `pnpm install` and `pnpm build`, with Chromium installed once
# (`pnpm --filter @sous-run/cli exec playwright install chromium`):
#   bash docs/proof/dynamic-workflows/story-2-5.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). Output goes to the terminal and to
# docs/proof/dynamic-workflows/story-2-5/run.log. It exits non-zero when a check fails.

set -uo pipefail
STORY=2
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 5

SERVE_PID=""
stop_all() {
  [ -n "$SERVE_PID" ] && kill -TERM "$SERVE_PID" 2>/dev/null
  drop_worlds
}
trap stop_all EXIT

WORD=juniper
FILE=tree.txt

step "a scratch project and a sous home, with no workflow file" new_world

start() {
  start_lead --team lead "You lead a small job with two helpers, started with your start tool, each with a name and a why of your choice. Start the first on Claude Code: set harness=claude, model=haiku and effort=low. Its job: write the file $FILE in its current folder holding one line, the name of a tree; before it writes the file it must ask its starter which tree to use, with handoff to person, then end its turn and wait for the answer. Start the second on Codex: set harness=codex, model=$LUNA and effort=low. Its job: write twenty numbered lines to the file slow.txt in its current folder, one line per shell command and one command per tool call: for each N from 1 to 20, run sleep 4; echo \"line N\" >> slow.txt as its own command, and wait for it before the next; then hand its result to its starter with handoff. Pass each job in the helper's prompt. You do not know the tree either: only the person knows it, so do not guess. When the first helper's question reaches you, ask the person with your own handoff to person, and when the person answers, pass the answer on to the helper as the note on its question says. While a helper of yours still works, end your turn without a handoff after each message, and do not wait for a helper that was stopped or resume it. When no helper of yours still works, hand to done saying what $FILE holds and which helpers sent a result."
}
step "a lead named lead on Sonnet, with the person in the run, starts a Haiku helper that must ask and a long Codex helper" start

helper_on() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, id, want] = process.argv.slice(1);
  const r = JSON.parse(fs.readFileSync(path.join(home, "runs", id, "run.json"), "utf8"));
  for (const h of r.helpers ?? []) {
    const c = JSON.parse(fs.readFileSync(path.join(home, "runs", h.id, "run.json"), "utf8"));
    const m = Object.keys(c.team.members)[0];
    if ((c.team.members[m].harness ?? c.agents[m]?.program ?? "claude") === want) console.log(h.id);
  }' "$H" "$RUN" "$1"; }
helpers_started() { [ "$(record "$RUN" '(r.helpers??[]).length')" -ge 2 ]; }
# The lead asked the person (an unread question from lead to person), the asking helper waits, and the other runs.
ready() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, lead, q, s] = process.argv.slice(1);
  const rec = (id) => JSON.parse(fs.readFileSync(path.join(home, "runs", id, "run.json"), "utf8"));
  const lines = fs.readFileSync(path.join(home, "runs", lead, "messages.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const read = new Set(lines.filter((l) => "read" in l).map((l) => l.read));
  const asked = lines.some((m) => m.from === "lead" && m.to === "person" && !read.has(m.seq));
  process.exit(asked && rec(q).status === "waiting" && rec(s).status === "running" ? 0 : 1);' "$H" "$RUN" "$Q" "$S"; }

question_waits() {
  until_ 240 "the lead started two helpers" helpers_started || return 1
  Q=$(helper_on claude); S=$(helper_on codex)
  [ -n "$Q" ] && [ -n "$S" ] || { echo "     no Claude Code helper and Codex helper: '$Q' '$S'"; return 1; }
  echo "     the asking helper is run $Q, the long one run $S"
  until_ 300 "the lead asked the person while the asking helper waits and the other runs" ready
}
step "the question goes up to the lead, which asks the person, while the Codex helper works" question_waits

serve() {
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
  local out code
  out=$("$NODE" "$PROOF/page-2.mjs" "http://127.0.0.1:$SERVE_PORT" "$H" "$OUT" "$RUN" "$Q" "$S" 2>&1)
  code=$?
  echo "$out" | redact
  echo "     page-2.mjs exited $code; the screenshots are story-2-5/*.png"
  return $code
}
step "the page: the asking helper's card reads Asked lead:, the Codex helper's page names Codex and heads its brief with lead, and its Stop stops it" page_

answer() {
  # The record of the run as it stood before the person answered.
  cp "$H/runs/$RUN/messages.jsonl" "$W/lead-thread-before-answer.jsonl"
  redact < "$W/lead-thread-before-answer.jsonl" > "$OUT/lead-thread-before-answer.jsonl"
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-after-stop.txt"
  call tell "$RUN" "The tree is $WORD."
  want_code 0 || return 1
  call wait "$RUN" --timeout 600 --json
  want_code 0 || return 1
  keep_records "$OUT/records" "$RUN"
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-end.txt"
}
step "the person answers the lead with sous tell, and the lead's run ends done" answer

checks() { check2 pageStop "$RUN" "$Q" "$S" "$WORD" "$FILE"; }
step "the starter got the same stop message as from the terminal, and the rest of the tree ended" checks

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
