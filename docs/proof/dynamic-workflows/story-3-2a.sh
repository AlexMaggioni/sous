#!/usr/bin/env bash
# Story 3, gate 2a: walk-through a of section 12, a council, run end to end on the built sous, with
# page screenshots. The person starts it with `sous run "Hold a council on docs/cache.md: ..."`, the
# prompt of ticket 7's live walk-through (packages/cli/test/live/walkthroughs.test.ts), whose steps
# make the run repeatable. The lead, on Claude Code (Sonnet, low), reads `sous catalog`, starts
# three plain sessions in its folder, waits for their proposals, and judges them. The person asks
# for a model the third helper's program does not list, so its first start is refused with the
# list, and the lead takes the lightest model the refusal names.
#
# No file holds the shape. The run is the prompt alone. The checks read the records, the turns and
# `sous status --tree --json`: each helper's program, model, effort, place, starter and why, each
# note sous wrote, and the result. `sous serve` runs on the same SOUS_HOME, and page-3.mjs takes the
# screenshots: the lead's page with its helpers, a helper's card and its own page, and the end.
#
# LEAD_PROGRAM picks the form. codex is the walk-through's own form: p-codex on Codex
# (gpt-6-luna, low), after the person asks for gpt-5. claude (the default while the Codex account
# is out) runs p-three on Claude Code (Haiku, low), after the person asks for haiku-3. The lead is on
# Claude Code in both. Each form keeps its evidence in story-3-2a/<form>-form/.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-2a.sh
#   LEAD_PROGRAM=codex bash docs/proof/dynamic-workflows/story-3-2a.sh
# It runs the built sous on the real Claude Code (and Codex in the codex form) with the person's
# logins. PORT sets the server's port; a free one by default. It exits 0 when every check passed and
# 1 when one failed.

LEAD_PROGRAM="${LEAD_PROGRAM:-claude}"

set -uo pipefail
STORY=3
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/world.sh"
source "$here/walk-3.sh"
case "$LEAD_PROGRAM" in codex | claude) ;; *) echo "LEAD_PROGRAM must be codex or claude"; exit 2 ;; esac

GATE=2a
OUT="$PROOF/story-3-2a/$LEAD_PROGRAM-form"
rm -rf "$OUT"; mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap stop_all EXIT
echo "# story 3, gate 2a, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ), the $LEAD_PROGRAM form" | tee -a "$LOG"

CACHE_DOC='# The price cache

The API reads each price from the database on every request. A read takes 40 ms, and prices change a few times a day. Propose how to cache them.'
TASK='Read docs/cache.md. Write your proposal for it, in ten lines at most, to proposals/NAME.md. Change no other file. Then hand to done with the path of your proposal.'
if [ "$LEAD_PROGRAM" = codex ]; then
  THIRD="   - p-codex: a plain session on Codex. The person asks for the model gpt-5, so set [\"harness=codex\", \"model=gpt-5\", \"effort=low\"]. If start refuses the model, read the models its answer lists, and call start again for p-codex with $LUNA, the lightest of them, in place of gpt-5."
else
  THIRD='   - p-three: a plain session on Claude Code. The person asks for the model haiku-3, so set ["model=haiku-3", "effort=low"]. If start refuses the model, read the models its answer lists, and call start again for p-three with haiku, the lightest of them, in place of haiku-3.'
fi
PROMPT="Hold a council on docs/cache.md: three proposals, then judge. Do these steps in order.
1. Run \`sous catalog\` in your shell, to see the harnesses and their models.
2. Start three helpers with the tool mcp__sous__start, each with a why of one line, and each with this prompt, with the helper's name in place of NAME: \"$TASK\"
   - p-one: a plain session on Claude Code, with set [\"model=haiku\", \"effort=low\"].
   - p-two: the same as p-one.
$THIRD
   Start no other helper.
3. End your turn without a handoff, to wait. Each result comes in a later prompt. While a helper still works, end your turn again. Call no handoff before step 4, since a handoff to done ends the run and stops the helpers.
4. Once the three results are in, read the three proposals, and hand to done with a message whose first line is \"WINNER: <name>\", with the name of the helper whose proposal is best, then one line on why."

setup() {
  new_world
  mkdir -p "$P/docs"
  printf '%s\n' "$CACHE_DOC" > "$P/docs/cache.md"
  git -C "$P" add docs/cache.md && git -C "$P" commit -q -m "Add docs/cache.md"
  echo "   committed docs/cache.md"
  serve_page
}
step "a project with docs/cache.md, and sous serve on its sous home" setup

begin_run() {
  start_lead "$PROMPT" || return 1
  echo "$RUN" > "$W/lead"
  until_ 420 "the lead started its three helpers" helpers_are "$RUN" 3 || return 1
  call status --tree "$RUN"
}
step "the person starts the council with sous run \"Hold a council on docs/cache.md: ...\"" begin_run
RUN=$(cat "$W/lead" 2>/dev/null || echo "")

while_working() {
  local first
  first=$(record "$RUN" 'r.helpers[0].id')
  shot helpers "$RUN" 1-lead-with-helpers.png || return 1
  shot card "$RUN" "$first" 2-helper-card-while-working.png
}
step "the lead's page while the helpers work: one line per helper, and a helper's card" while_working

ending() {
  wait_end "$RUN" || return $?
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree.txt"
  in_dir "$P" sous status --tree "$RUN" --json > "$W/tree.json"
  redact < "$W/tree.json" > "$OUT/tree.json"
  local folder
  folder=$(record "$RUN" r.folder)
  [ -d "$folder/proposals" ] && cp -R "$folder/proposals" "$OUT/proposals"
  keep_records "$OUT/records" "$RUN"
  echo "     the result: $(record "$RUN" r.result | head -3 | redact)"
}
step "the run ends, and the records, the tree and the proposals are kept" ending
blocked_stop

pages() {
  local all=0 id third
  third=$([ "$LEAD_PROGRAM" = codex ] && echo p-codex || echo p-three)
  shot helpers "$RUN" 3-lead-with-helpers-done.png || all=1
  for id in $(record "$RUN" '(r.helpers ?? []).map((h) => h.id).join(" ")'); do
    if [ "$(record "$id" r.parent.name)" = "$third" ]; then
      shot card "$RUN" "$id" "4-card-$third.png" || all=1
      shot head "$id" "5-helper-page-$third.png" || all=1
    fi
  done
  shot end "$RUN" 6-end.png || all=1
  return $all
}
step "the pages at the end: the helpers, the $([ "$LEAD_PROGRAM" = codex ] && echo p-codex || echo p-three) card and page, and the end" pages

checks() {
  check3 walk_a "$RUN" "$LEAD_PROGRAM" "$W/tree.json" | tee "$OUT/check.txt"
  local code=${PIPESTATUS[0]}
  check3 cost "$RUN" | tee "$OUT/cost.txt"
  return "$code"
}
step "the records and turns show what the lead chose, and the run went as walk-through a says" checks

could_fail() {
  local all=0
  broken catalog "FAIL the lead ran sous catalog in its shell" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); putl(f, jsonl(f).map((l) => ({ ...l, text: l.text.replaceAll("sous catalog", "sous status") })));' || all=1
  broken refusal "FAIL start refused model=" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); putl(f, jsonl(f).map((l) => (l.kind === "toolResult" ? { ...l, text: l.text.replace(/ has no model /, " took the model ") } : l)));' || all=1
  broken model "the walk-through wants [{\"name\":\"p-one\"" \
    'const t = json(tree); t.find((r) => r.name === "p-one").members[0].model = "opus"; put(tree, t);' || all=1
  broken continue "FAIL the lead had" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); const ls = jsonl(f); const i = ls.findIndex((l) => l.turn === 2 && l.role === "user" && l.kind === "text"); ls[i] = { ...ls[i], text: "Continue, or hand off when you are done." }; putl(f, ls);' || all=1
  broken reply "FAIL start's reply for p-one" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); putl(f, jsonl(f).map((l) => (l.kind === "toolResult" && l.text.startsWith("Started the helper p-one,") ? { ...l, text: l.text.replace("It shares your folder", "It works in the folder") } : l)));' || all=1
  broken handoff "FAIL the lead handed to done once" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); putl(f, jsonl(f).map((l) => (l.kind === "toolResult" && l.text.startsWith("Handed to done") ? { ...l, text: "Handed to done." } : l)));' || all=1
  broken order "FAIL the note on" \
    'const f = path.join(run(L), "run.json"); const r = json(f); r.helpers.reverse(); put(f, r);' || all=1
  broken result "FAIL p-two's result follows its note" \
    'const f = path.join(run(L), "messages.jsonl"); putl(f, jsonl(f).map((m) => (m.from === "p-two" && m.to === "agent" && !m.by ? { ...m, text: "A result p-two never sent." } : m)));' || all=1
  broken read "FAIL the lead read proposals/" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); const ls = jsonl(f); const h = ls.findIndex((l) => l.kind === "toolCall" && l.toolName.endsWith("__handoff")); const u = ls.slice(0, h).findLastIndex((l) => l.role === "user" && l.kind === "text"); putl(f, ls.map((l, i) => (i > u && i < h && l.kind === "toolResult" ? { ...l, text: "" } : l)));' || all=1
  return $all
}
CHECK_ARGS=(walk_a "$RUN" "$LEAD_PROGRAM")
step "the check fails on records where the lead skipped the catalog, the model was not refused, a helper ran on another model, sous sent the lead a Continue, sous replied to a start or the handoff in other words, a note's count named the helpers in another order, a result was not the one after its note, or the lead did not read the proposals" could_fail

step "sous serve stops, and its port no longer answers" stop_page
finish_walk
