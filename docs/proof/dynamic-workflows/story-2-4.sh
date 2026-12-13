#!/usr/bin/env bash
# Story 2, gate 4: stopping one helper tells the lead, and a tree resume leaves that helper stopped.
# A lead on Claude Code (Sonnet, low), with the person in the run, starts two long helpers: one on
# Claude Code (Haiku, low) and one on Codex (gpt-6-luna, low), each writing numbered lines with one
# shell command per line. The script stops the Haiku helper with `sous stop <helper>` once its file
# has two lines, and checks:
#   - the stop's output line;
#   - the lead's next turn, with the stop message and the note that names `sous resume <id>`;
#   - the lead does not wait for it while the other finishes: the other's result comes with
#     "No helper of yours still works.", and the lead asks the person.
# Then `sous stop <lead>` and `sous resume <lead>`, with `sous status --tree` and `--json` before and
# after: the stopped helper stays stopped and the lead gets no second stop message. Then
# `sous resume <helper>` brings it back and its ending reaches the lead once.
#
# The last criterion: the lead's run waits for the person, with its question open, while the helper
# is resumed and ends. The helper's ending must reach the lead in a turn of its own before the
# person answers, once, and the lead's run must then wait for the person again, or end. The script
# saves what it saw before the resume (before-resume.json) and once the lead read the ending
# (after-ending.json, wait-again.txt), and only then answers as the person. Its last step runs the
# same check on the first run's records, from commit d84faf4d, where the ending came only after the
# person's answer, and wants it to fail (could-fail.txt).
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-2-4.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). Output goes to the terminal and to
# docs/proof/dynamic-workflows/story-2-4/run.log. It exits non-zero when a check fails.

set -uo pipefail
STORY=2
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 4

step "a scratch project and a sous home, with no workflow file" new_world

TASK='write COUNT numbered lines to the file FILE in your current folder, one line per shell command and one command per tool call: for each N from 1 to COUNT, run sleep 4; echo "line N" >> FILE as its own command, and wait for it before the next. Do not put two lines in one command and do not write a script. After the last line, hand your result with handoff to done, which gives it to your starter, saying how many lines FILE has.'
job() { local t=${TASK//FILE/$1}; echo "${t//COUNT/$2}"; }

start() {
  start_lead "You lead a small job with two helpers, started with your start tool, each with a name and a why of your choice. Start the first on Claude Code: set harness=claude, model=haiku and effort=low; its job: $(job lines-a.txt 15) Start the second on Codex: set harness=codex, model=$LUNA and effort=low; its job: $(job lines-b.txt 10) Pass each job word for word in the helper's prompt. After you start them, end your turn without a handoff. Each time a message reaches you, read the note on it: while a helper of yours still works, end your turn without a handoff again. Do not wait for a helper that was stopped and do not resume it. If a helper asks you a question, answer it with sous tell as its note says. When no helper of yours still works, ask the person with handoff to person whether to finish, naming the helpers that sent a result. When the person says to finish, hand to done naming each helper that sent a result and what it said."
}
step "a lead on Sonnet, with the person in the run, starts a Haiku helper and a Codex helper with long tasks" start

helpers_started() { [ "$(record "$RUN" '(r.helpers??[]).length')" -ge 2 ]; }
file_lines() { local f; f="$(record "$RUN" r.folder)/$1"; [ -f "$f" ] && [ "$(wc -l < "$f")" -ge "$2" ]; }
status_of() { record "$1" r.status; }
is_status() { [ "$(status_of "$1")" = "$2" ]; }
# The helper on Claude Code is the one the script stops.
helper_on() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, id, want] = process.argv.slice(1);
  const r = JSON.parse(fs.readFileSync(path.join(home, "runs", id, "run.json"), "utf8"));
  for (const h of r.helpers ?? []) {
    const c = JSON.parse(fs.readFileSync(path.join(home, "runs", h.id, "run.json"), "utf8"));
    const m = Object.keys(c.team.members)[0];
    if ((c.team.members[m].harness ?? c.agents[m]?.program ?? "claude") === want) console.log(h.id);
  }' "$H" "$RUN" "$1"; }
# How many messages in the lead's thread come from the helper's name with the text given, or with any text.
from_helper() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, lead, id, text] = process.argv.slice(1);
  const r = JSON.parse(fs.readFileSync(path.join(home, "runs", lead, "run.json"), "utf8"));
  const name = (r.helpers ?? []).find((h) => h.id === id).name;
  const lines = fs.readFileSync(path.join(home, "runs", lead, "messages.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  console.log(lines.filter((m) => m.from === name && m.to === "agent" && (!text || m.text === text)).length);' "$H" "$RUN" "$1" "${2:-}"; }
stop_read() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, lead, id] = process.argv.slice(1);
  const r = JSON.parse(fs.readFileSync(path.join(home, "runs", lead, "run.json"), "utf8"));
  const name = (r.helpers ?? []).find((h) => h.id === id).name;
  const lines = fs.readFileSync(path.join(home, "runs", lead, "messages.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const stop = lines.find((m) => m.from === name && /was stopped before it sent a result/.test(m.text ?? ""));
  process.exit(stop && lines.some((l) => l.read === stop.seq) ? 0 : 1);' "$H" "$RUN" "$1"; }

stop_helper() {
  until_ 240 "the lead started two helpers" helpers_started || return 1
  A=$(helper_on claude); B=$(helper_on codex)
  [ -n "$A" ] && [ -n "$B" ] || { echo "     no Claude Code helper and Codex helper: '$A' '$B'"; return 1; }
  echo "     the Claude Code helper is run $A, the Codex helper run $B"
  until_ 240 "lines-a.txt has two lines" file_lines lines-a.txt 2 || return 1
  call stop "$A"
  printf '%s\n%s\n' "$OUT_" "$ERR_" | redact > "$OUT/stop-helper.txt"
  want_code 0 || return 1
  until_ 120 "the lead read the stop message in a new turn" stop_read "$A"
}
step "sous stop <the Haiku helper> once its file has two lines; the lead reads the stop message" stop_helper

other_finishes() {
  until_ 400 "the Codex helper finished and the lead asked the person (the lead's run waits)" is_status "$RUN" waiting || return 1
  echo "     the Haiku helper is $(status_of "$A"), the Codex helper $(status_of "$B")"
  is_status "$A" stopped
}
step "the Codex helper finishes while the stopped one stays stopped, and the lead asks the person" other_finishes

tree() {
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-$1.txt"
  LINES_=0 call status --tree "$RUN" --json
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-$1.json"
}
step "sous status --tree <lead> and --json, before the lead's stop" tree before

stop_resume_lead() {
  call stop "$RUN"
  printf '%s\n%s\n' "$OUT_" "$ERR_" | redact > "$OUT/stop-lead.txt"
  want_code 0 || return 1
  call resume "$RUN"
  printf '%s\n%s\n' "$OUT_" "$ERR_" | redact > "$OUT/resume-lead.txt"
  want_code 0 || return 1
  until_ 120 "the lead's run waits for the person again" is_status "$RUN" waiting || return 1
  echo "     the Haiku helper is $(status_of "$A"); the lead's thread has $(from_helper "$A" "The helper $(record "$RUN" "r.helpers.find(h=>h.id==='$A').name") was stopped before it sent a result.") stop message(s)"
  is_status "$A" stopped
}
step "sous stop <lead> and sous resume <lead>: the stopped helper stays stopped" stop_resume_lead

step "sous status --tree <lead> and --json, after the lead's resume" tree after

# What the lead's run and thread show now, as JSON: its status, its unread questions to the person,
# the helper's ending (its seq, when it came and when the lead read it) when the helper's result is
# given, its questions to the person, and whether the person answered one.
lead_state() { "$NODE" -e '
  const fs = require("fs"), path = require("path");
  const [home, lead, id, result] = process.argv.slice(1);
  const r = JSON.parse(fs.readFileSync(path.join(home, "runs", lead, "run.json"), "utf8"));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const status = r.status === "running" && r.pid !== undefined && !alive(r.pid) ? "interrupted" : r.status;
  const name = (r.helpers ?? []).find((h) => h.id === id).name;
  const lines = fs.readFileSync(path.join(home, "runs", lead, "messages.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const read = new Map(lines.filter((l) => "read" in l).map((l) => [l.read, l.at]));
  const msgs = lines.filter((l) => "seq" in l);
  const asked = msgs.filter((m) => m.to === "person");
  const open = asked.filter((m) => !read.has(m.seq)).map((m) => m.seq);
  const ending = result ? msgs.find((m) => m.from === name && m.to === "agent" && m.text === result) : undefined;
  const answered = msgs.some((m) => m.from === "person" && m.to === "agent" && !m.by && asked.some((q) => q.seq < m.seq));
  console.log(JSON.stringify({ leadStatus: status, open, asked: asked.map((m) => ({ seq: m.seq, at: m.at })), ending: ending ? { seq: ending.seq, at: ending.at, readAt: read.get(ending.seq) ?? null } : null, personAnswered: answered, at: new Date().toISOString() }));' "$H" "$RUN" "$A" "${1:-}"; }
state_has() { lead_state "${2:-}" | "$NODE" -e 'const s=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(eval(process.argv[1])?0:1)' "$1"; }

resume_helper() {
  lead_state > "$OUT/before-resume.json"
  echo "     before the resume: $(cat "$OUT/before-resume.json")"
  state_has 's.leadStatus === "waiting" && s.open.length >= 1' || { echo "     the lead's run does not wait for the person with its question open"; return 1; }
  call resume "$A"
  printf '%s\n%s\n' "$OUT_" "$ERR_" | redact > "$OUT/resume-helper.txt"
  want_code 0 || return 1
  echo "     the lead's run is $(status_of "$RUN") right after the resume"
  until_ 400 "the resumed helper ended" is_status "$A" done || return 1
  RESULT_A=$(record "$A" r.result)
  local ok_=0
  until_ 240 "the helper's ending reached the lead's thread and a turn of the lead read it" state_has 's.ending && s.ending.readAt' "$RESULT_A" || ok_=1
  until_ 240 "the lead's run waits for the person again, or ended" state_has '["waiting","done"].includes(s.leadStatus)' "$RESULT_A" || ok_=1
  lead_state "$RESULT_A" > "$OUT/after-ending.json"
  echo "     after the ending: $(cat "$OUT/after-ending.json")"
  call wait "$RUN" --json --timeout 30
  printf 'exit %s\n%s\n%s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/wait-again.txt"
  cp "$H/runs/$RUN/messages.jsonl" "$W/lead-thread-before-answer.jsonl"
  redact < "$W/lead-thread-before-answer.jsonl" > "$OUT/lead-thread-before-answer.jsonl"
  return $ok_
}
step "sous resume <the Haiku helper> while the lead waits for the person; it ends, and its ending reaches the lead before the person answers" resume_helper

answer() {
  if is_status "$RUN" waiting; then
    call tell "$RUN" "Yes, finish now."
    want_code 0 || return 1
  else
    echo "     the lead's run is $(status_of "$RUN"), so the person sends no answer"
  fi
  call wait "$RUN" --timeout 600 --json
  want_code 0 || return 1
  keep_records "$OUT/records" "$RUN"
  local folder; folder=$(record "$RUN" r.folder)
  for f in lines-a.txt lines-b.txt; do [ -f "$folder/$f" ] && cp "$folder/$f" "$OUT/$f"; done
}
step "the person tells the lead to finish, and the lead's run ends done" answer

checks() { check2 stopOne "$RUN" "$A" "$OUT"; }
step "the stop told the lead once, the lead did not wait for the stopped helper, the tree resume left it stopped, and its ending reached the lead once, in a turn of its own before the person answered" checks

# The same check on the first run's records, at commit d84faf4d (sous at ffb50a4b), where helper-a's
# ending reached the lead only with the person's answer. The last criterion must fail there.
FIRST=d84faf4d FIRST_LEAD=20261210-013657-7588 FIRST_A=20261210-013701-4afb
could_fail() {
  local d="$W/first-run" out code
  mkdir -p "$d/home/runs"
  git -C "$ROOT" archive "$FIRST" docs/proof/dynamic-workflows/story-2-4 | tar -x -C "$d" || return 1
  cp -R "$d/docs/proof/dynamic-workflows/story-2-4/records/." "$d/home/runs/"
  out=$("$NODE" "$PROOF/check-2.mjs" stopOne "$d/home" "$d" 0 "$FIRST_LEAD" "$FIRST_A" "$d/docs/proof/dynamic-workflows/story-2-4" 2>&1)
  code=$?
  { echo "\$ node check-2.mjs stopOne <a home whose runs are story-2-4/records at $FIRST> <world> 0 $FIRST_LEAD $FIRST_A <story-2-4 at $FIRST>"; printf '%s\n' "$out"; echo "exit $code"; } | sed "s#$d#<the first run, from git>#g" | redact > "$OUT/could-fail.txt"
  echo "     check-2.mjs stopOne on the first run's records exited $code; its FAIL lines:"
  printf '%s\n' "$out" | grep "FAIL" | sed "s#$d#<the first run, from git>#g" | redact
  [ "$code" = 1 ] && printf '%s\n' "$out" | grep -q "FAIL .*result entered the lead's thread as #.*before the person answered" && printf '%s\n' "$out" | grep -q "FAIL that turn, at .*is its own"
}
step "the last criterion fails on the first run's records, at $FIRST" could_fail

finish
