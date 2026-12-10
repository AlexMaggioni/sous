#!/usr/bin/env bash
# Story 2, gate 2: the person in the run. `sous run` without --hands-off starts a lead on Claude Code
# (Sonnet, low). The lead starts one helper on Codex (gpt-6-luna, low) that must ask its starter for
# a word that only the person knows. The question goes up to the lead, which must not guess and asks
# the person with its own handoff. While the helper still waits, `sous wait <lead run>` exits 3 with
# the lead's question in its text and its JSON. Then `sous tell <lead run> "<answer>"` as the person:
# the lead passes the answer on with sous tell, the helper writes it, and the tree ends done.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-2-2.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). Output goes to the terminal and to
# docs/proof/dynamic-workflows/story-2-2/run.log. It exits non-zero when a check fails.

set -uo pipefail
STORY=2
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 2

WORD=tangerine
FILE=color.txt

step "a scratch project and a sous home, with no workflow file" new_world

start() {
  start_lead "You lead a small job and start one helper for it with your start tool. Run the helper on Codex: set harness=codex, model=$LUNA and effort=low. Name it and give a why as you like. The helper's job is to write the file $FILE in its current folder, holding one line: the name of a color. Tell the helper that, before it writes the file, it must ask its starter which color to use, with handoff to person, then end its turn and wait for the answer. You do not know the color either: only the person knows it, so do not guess and do not pick one. When the helper's question reaches you, ask the person with your own handoff to person, and when the person answers, pass the answer on to the helper as the note on its question says. While the helper works, end your turn without a handoff. When it sends its result, hand to done saying what $FILE holds."
}
step "a lead on Sonnet, with the person in the run, starts a Codex helper that must ask for a color only the person knows" start

# The lead asked the person (an unread question from agent to person in its thread) and its helper waits.
lead_asks() {
  "$NODE" -e '
    const fs = require("fs"), path = require("path");
    const [home, id] = process.argv.slice(1);
    const lines = (f) => fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    const r = JSON.parse(fs.readFileSync(path.join(home, "runs", id, "run.json"), "utf8"));
    const asked = lines(path.join(home, "runs", id, "messages.jsonl")).some((m) => m.from === "agent" && m.to === "person" && !m.read);
    const h = (r.helpers ?? [])[0];
    const hr = h && JSON.parse(fs.readFileSync(path.join(home, "runs", h.id, "run.json"), "utf8"));
    if (["done", "failed", "stopped"].includes(r.status)) { console.error("the lead ended: " + r.status); process.exit(0); }
    process.exit(asked && hr && hr.status === "waiting" ? 0 : 1);
  ' "$H" "$RUN"
}
wait_for_question() {
  until_ 300 "the lead asked the person while its helper waits" lead_asks || return 1
  [ "$(record "$RUN" r.status)" = running ] || { echo "     the lead is $(record "$RUN" r.status), not running"; return 1; }
}
step "the helper's question reaches the lead, which asks the person" wait_for_question

wait_three() {
  call wait "$RUN" --timeout 20
  WAIT_TEXT=$OUT_
  printf 'exit %s\nstdout: %s\nstderr: %s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/wait.txt"
  want_code 3 || return 1
  call wait "$RUN" --timeout 20 --json
  WAIT_JSON=$OUT_
  printf 'exit %s\nstdout: %s\nstderr: %s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/wait-json.txt"
  want_code 3 || return 1
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-waiting.txt"
  call status --tree "$RUN" --json
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-waiting.json"
}
step "sous wait <lead> and sous wait <lead> --json exit 3 with the question while the helper waits" wait_three

checks_before() { check2 personWaits "$RUN" "$WAIT_JSON" "$WAIT_TEXT"; }
step "the question went up to the lead, which asked the person, and wait shows the lead's question" checks_before

answer() {
  call tell "$RUN" "The color is $WORD."
  want_code 0 || return 1
  call wait "$RUN" --timeout 600 --json
  printf 'exit %s\nstdout: %s\nstderr: %s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/wait-end.txt"
  want_code 0 || return 1
  keep_records "$OUT/records" "$RUN"
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree-done.txt"
}
step "the person answers with sous tell <lead run>, and sous wait exits 0" answer

checks_after() { check2 personAnswered "$RUN" "$WORD" "$FILE"; }
step "the answer reached the helper through the lead, the helper used it, and the tree ended done" checks_after

finish
