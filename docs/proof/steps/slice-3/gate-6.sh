#!/usr/bin/env bash
# Gate 6: in a browser, a run's page shows its steps and exits, the transcript of an entry and an
# artifact, and approving from the page moves the run on. The page passes its accessibility checks
# at both sizes and in both themes.
#
# The workflow `review` has a step of real Claude Code (haiku, low effort) that saves plan.md, a
# Markdown file with a heading and a numbered list, then an approval with the exits ship and redo,
# then a step that ends the run. Once the run waits for the approval, gate-6-page.mjs drives the
# run's page in Chromium (playwright, from packages/cli2): the steps and the exits of the graph, the
# step panel of plan.1, its transcript, the artifact plan.md, and axe on each view at 1440x900 and
# 375x812 in light and dark. It approves from the page's box with the exit ship and a note, and
# sees the run done on the page. Then this script reads the run's own files: the approval the page
# sent, the entry it went to, and the run done. Screenshots and axe.json are in gate-6/.
#
#   bash docs/proof/steps/slice-3/gate-6.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=6
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

cat >"$PROJECT/.sous/workflows/review.yaml" <<'EOF'
name: review
description: Writes a plan, waits for its approval, then ends.
steps:
  - id: plan
    prompt: |
      Save the artifact plan.md with exactly this Markdown text, and nothing else:

      # The plan

      ## Steps

      1. Add the test.
      2. Make it pass.

      Then call the tool handoff with the message: The plan is saved.
    outputs:
      plan.md: The plan.
  - id: gate
    approval: Ship the plan?
    to:
      - { step: finish, name: ship }
      - { step: plan, name: redo }
  - id: finish
    prompt: Call the tool handoff now with the message Shipped, and nothing else.
EOF
commit_project review

start_run review
wait_run "$RUN" 600
same "the run waits for the approval (wait exits 3)" "$WAIT_CODE" 3
same "what waits is gate.1's approval" "$(jq -r '.waits[0] | "\(.entry) \(.kind)"' <<<"$WAITED")" "gate.1 approval"
has "plan.1 saved plan.md as asked" "$(find "$RUN_DIR/steps/plan" -path '*/out/plan.md' | head -1)" "2. Make it pass."

NOTE="Approved from the page, gate 6."
echo
echo "The page, in Chromium:"
node "$PROOF_DIR/gate-6-page.mjs" "$(server_field url)" "$RUN" "$NOTE" "$EVIDENCE"
same "the browser part exits 0" "$?" 0

echo
echo "The run's own files after the approval:"
wait_run "$RUN" 120
same "the run is done (wait exits 0)" "$WAIT_CODE" 0
same "run.json's status" "$(recorded "$RUN")" done
same "events.jsonl: the page's approval" "$(jq -r 'select(.kind=="approved") | "\(.entry) \(.exit) \(.note)"' "$RUN_DIR/events.jsonl")" "gate.1 ship $NOTE"
same "events.jsonl: the entries, the approval then finish.1" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "plan.1 gate.1 finish.1 "
same "the run's result, from finish.1" "$(jq -r .result "$RUN_DIR/run.json")" Shipped
has "finish.1's input has the page's note" "$RUN_DIR/steps/finish/1/input.md" "$NOTE"
keep_run run

finish
