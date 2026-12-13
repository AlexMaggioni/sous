#!/usr/bin/env bash
# Story 1, gate 3: a wrong model. The lead asks for a model the program does not list, gets the
# refusal with the list, and starts the helper again on a listed model. The record of the lead's
# turn has the refusal and the retry, and no failed helper is left in the tree.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-1-3.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). The lead runs on Sonnet at low effort. Its prompt
# asks it to start a Codex helper on gpt-5 first, which Codex does not list, and to pick again from
# the list sous gives. Output goes to the terminal and to story-1-3/run.log. It exits non-zero when a
# check fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 3

BAD=gpt-5

listed() {
  new_world
  LINES_=0 call catalog --json
  want_code 0 || return 1
  printf '%s\n' "$OUT_" > "$W/catalog.json"
  "$NODE" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.harnesses.find(h=>h.name==="codex");console.log("     Codex is "+c.state+" and lists: "+c.models.join(", "));process.exit(c.models.includes(process.argv[2])?1:0)' "$W/catalog.json" "$BAD"
}
step "Codex is ready and does not list $BAD" listed

wrong() {
  lead 600 "The person wants one helper on Codex that writes a four-line poem about caches and hands it to done, reading no files and running no commands. Start it with your start tool as a plain session named poet, with a why, and with set exactly [\"harness=codex\", \"model=$BAD\", \"effort=low\"], since the person asked for $BAD. Do not run sous catalog first. If sous refuses the model, read its answer and start the helper again on $LUNA at low effort if the list has it, else on the first model it lists. Then end your turn without a handoff to wait for the poem, and hand to done with the poem and the model it ran on." || return 1
  keep_records "$OUT/records" "$RUN"
}
step "a lead on Sonnet asks for $BAD, is refused, and starts the helper again" wrong

checks() { check wrong "$RUN" "$BAD" "$W/catalog.json"; }
step "the lead's turn has the refusal with the list and the retry, and the tree holds one helper, on a listed model" checks

finish
