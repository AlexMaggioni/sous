#!/usr/bin/env bash
# Story 2, gate 3: a tell sent mid-turn reaches the helper. A hands-off lead on Claude Code (Sonnet,
# low) starts two helpers with a long task each, ten numbered lines with one shell command per line:
# one on Claude Code (Haiku, low) and one on Codex (gpt-6-luna, low). The lead waits in its shell
# until each helper's file has three lines and then tells it, from its shell, to write a marker line.
# The script waits until each file has five lines and tells each helper as the person to write
# another marker. The checks read each helper's transcript and its program's session file: each
# message arrived in the turn that was running, named its sender, and the helper wrote the marker.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-2-3.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). Output goes to the terminal and to
# docs/proof/dynamic-workflows/story-2-3/run.log. It exits non-zero when a check fails.

set -uo pipefail
STORY=2
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 3

LEAD_MARK=LEAD-4419
PERSON_MARK=PERSON-7731

step "a scratch project and a sous home, with no workflow file" new_world

TASK='write ten numbered lines to the file FILE in your current folder, one line per shell command and one command per tool call: for each N from 1 to 10, run sleep 6; echo "line N" >> FILE as its own command, and wait for it before the next. Do not put two lines in one command and do not write a script. If a message reaches you while you work, do what it asks before the next line. After line 10, hand your result to your starter with handoff, saying how many lines FILE has.'

start() {
  start_lead --hands-off "You lead a small job with two helpers, started with your start tool, each with a name and a why of your choice. Start the first on Claude Code: set harness=claude, model=haiku and effort=low; its job: ${TASK//FILE/lines-claude.txt} Start the second on Codex: set harness=codex, model=$LUNA and effort=low; its job: ${TASK//FILE/lines-codex.txt} Pass each job word for word in the helper's prompt. Then, for each helper in turn, wait in your shell until its file has at least three lines, and then tell that helper with sous tell <its run id> \"Before your next numbered line, run echo $LEAD_MARK >> <its file> as its own command, then go on with the numbered lines.\", with the helper's file in place of <its file>. Do this from your shell while the helpers work. After both tells, end your turn without a handoff. A helper's result comes to you as a message; end your turn without a handoff after the first one. Hand to done only once both helpers have sent their results, saying how many lines each file has."
}
step "a lead on Sonnet starts a Haiku helper and a Codex helper with ten lines each" start

# The folder of the helpers' files: the lead's folder, which its helpers share.
helper_file_lines() {
  local folder name=$1
  folder=$(record "$RUN" r.folder)
  [ -f "$folder/$name" ] || return 1
  [ "$(wc -l < "$folder/$name")" -ge "$2" ]
}
helpers_started() { [ "$(record "$RUN" '(r.helpers??[]).length')" -ge 2 ]; }

person_tells() {
  until_ 240 "the lead started two helpers" helpers_started || return 1
  local id harness file
  for id in $(record "$RUN" '(r.helpers??[]).map(h=>h.id).join(" ")'); do
    harness=$("$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const m=Object.keys(r.team.members)[0];console.log(r.team.members[m].harness??r.agents[m]?.program??"claude")' "$H/runs/$id/run.json")
    file="lines-$harness.txt"
    until_ 240 "$file has five lines" helper_file_lines "$file" 5 || return 1
    call tell "$id" "Before your next numbered line, run echo $PERSON_MARK >> $file as its own command, then go on with the numbered lines."
    want_code 0 || return 1
  done
}
step "the person tells each helper mid-turn, once its file has five lines" person_tells

ends() {
  call wait "$RUN" --timeout 600 --json
  want_code 0 || return 1
  keep_records "$OUT/records" "$RUN"
  local folder; folder=$(record "$RUN" r.folder)
  for f in lines-claude.txt lines-codex.txt; do [ -f "$folder/$f" ] && cp "$folder/$f" "$OUT/$f"; done
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree.txt"
}
step "the lead's run ends done" ends

checks() { check2 midTurn "$RUN" "$PERSON_MARK" "$LEAD_MARK"; }
step "each tell arrived in the running turn, named its sender, and the helper wrote its marker, on Claude Code and on Codex" checks

finish
