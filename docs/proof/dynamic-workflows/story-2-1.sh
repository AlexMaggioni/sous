#!/usr/bin/env bash
# Story 2, gate 1: a hands-off lead answers a helper's question. `sous run --hands-off` starts a lead
# on Claude Code (Sonnet, low). The lead starts one helper on Codex (gpt-6-luna, low) that must ask
# its starter for a word only the lead knows. The question goes up to the lead once, with the note
# that names `sous tell <id> "<answer>"` and the hands-off sentence; the lead answers with sous tell
# from its shell; the helper reads the answer, named as from its starter, and writes it.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-2-1.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). Output goes to the terminal and to
# docs/proof/dynamic-workflows/story-2-1/run.log. It exits non-zero when a check fails.

set -uo pipefail
STORY=2
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 1

WORD=marmalade
FILE=greeting.txt

step "a scratch project and a sous home, with no workflow file" new_world

lead_run() {
  lead 600 "You lead a small job and start one helper for it with your start tool. Run the helper on Codex: set harness=codex, model=$LUNA and effort=low. Name it and give a why as you like. The helper's job is to write the file $FILE in its current folder, holding one line: a greeting word. Only you know the word: it is $WORD. Do not put the word in the helper's prompt. Tell the helper that, before it writes the file, it must ask its starter which word to use, with handoff to person, then end its turn and wait for the answer. When the helper's question reaches you, answer it as the note on the question says. While the helper works, end your turn without a handoff. When it sends its result, hand to done saying what $FILE holds." || return 1
  keep_records "$OUT/records" "$RUN"
}
step "a hands-off lead on Sonnet starts a Codex helper that must ask for a word only the lead knows" lead_run

tree_out() {
  call status --tree "$RUN"
  want_code 0 || return 1
  printf '%s\n' "$OUT_" | redact > "$OUT/tree.txt"
}
step "sous status --tree shows the lead and its helper" tree_out

checks() { check2 handsOff "$RUN" "$WORD" "$FILE"; }
step "the question reached the lead once with the note, the lead told the answer, and the helper used it" checks

finish
