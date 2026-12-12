#!/usr/bin/env bash
# Gate 1: `check` passes the example of 3.1 and names each problem of a file that has one of every
# kind in 3.6.
#
# The project holds the two workflows of 3.1 as the design writes them, the agents they name and
# the committed .sous/scripts/tests.sh. `check ticket` must exit 0 with no problem. The workflow
# bad.yaml has one of each problem 3.6 lists, and two where a line of 3.6 names two kinds. `check
# bad` must exit 1 and name each of them. No agent takes a turn.
#
#   bash docs/proof/steps/slice-1/gate-1.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
GATE=1
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

W=$PROJECT/.sous/workflows
A=$PROJECT/.sous/agents

# The example of 3.1, as the design writes it.
cat >"$W/ticket.yaml" <<'EOF'
name: ticket
description: Plan a ticket, get the plan approved, implement it behind a test script, review it from two sides at once, and wrap it up.
inputs:
  ticket:
    type: string
    required: true
    description: The ticket to deliver, as text.
context: |
  You work on the repository in your folder. This run delivers one ticket:

  {{ticket}}
defaults:
  model: sonnet
steps:
  - id: plan
    agent: planner
    prompt: Read the code the ticket touches and write the plan.
    outputs:
      plan.md: The plan, as numbered steps, each with the files it changes and how to test it.

  - id: approve-plan
    approval: Read the plan. Approve it, or send it back with a note.
    inputs: [plan/plan.md]
    to:
      - step: implement
        name: approve
      - step: plan
        name: revise
        when: The plan needs changes. The note says which.

  - id: implement
    agent: implementer
    prompt: Implement the plan with its tests, then commit your work on this branch.
    inputs: [plan/plan.md]
    handoff:
      - .sous/scripts/tests.sh
    max_entries: 3

  - id: review
    parallel:
      - id: correctness
        agent: reviewer
        prompt: Review the last commits for bugs against the plan. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each blocker with its file and line, or "No blockers."
      - id: tests
        agent: reviewer
        prompt: Review the tests of the last commits. Name each behavior of the plan no test covers. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each missing test, or "No blockers."

  - id: decide
    agent: reviewer
    fresh: true
    prompt: Read both findings files and decide whether the change can ship.
    inputs: [review/correctness/findings.md, review/tests/findings.md]
    outputs:
      verdict.json:
        description: Your decision.
        schema:
          type: object
          required: [ship, blockers]
          properties:
            ship: { type: boolean }
            blockers: { type: array, items: { type: string } }
    to:
      - step: implement
        when: A finding is a blocker. Your message lists each one.
      - step: wrap-up
        when: No finding is a blocker.

  - id: wrap-up
    workflow: wrap-up
    with:
      ticket: "{{ticket}}"
EOF
cat >"$W/wrap-up.yaml" <<'EOF'
name: wrap-up
description: Run the tests one last time and write the summary of a delivered ticket.
inputs:
  ticket: { type: string, required: true }
steps:
  - id: last-tests
    script: .sous/scripts/tests.sh
  - id: summary
    prompt: Write the summary of what this run changed for the ticket "{{ticket}}", from the git log of this branch.
    outputs:
      summary.md: What changed, how it was tested, and what the reviewer should look at first.
EOF
for name in planner implementer reviewer; do
  printf -- '---\ndescription: The %s of the example.\n---\nYou are the %s.\n' "$name" "$name" >"$A/$name.md"
done
printf '#!/usr/bin/env bash\necho "tests pass"\n' >"$PROJECT/.sous/scripts/tests.sh"
chmod +x "$PROJECT/.sous/scripts/tests.sh"

# A file with one problem of each kind in 3.6. The steps start and again loop with no way out, so
# no path reaches done and each step after them is one no exit reaches. A `to` or an `on_fail` to
# no step would count as a way to done, so those sit on steps no exit reaches.
cat >"$W/bad.yaml" <<'EOF'
name: bad
colour: red
steps:
  - id: start
    prompt: Start.
    outputs:
      plan.md: The plan.
    to: again
  - id: again
    prompt: Again.
    to: start
  - id: unknown-key
    prompt: A step with a key the schema does not have.
    colour: blue
  - id: wrong-type
    prompt: A step with a value of the wrong type.
    max_entries: many
  - id: no-kind
    inputs: [start/plan.md]
  - id: two-kinds
    prompt: Two kinds.
    script: .sous/scripts/ok.sh
  - id: to-nowhere
    prompt: An exit to no step.
    to: nowhere
  - id: fail-nowhere
    script: .sous/scripts/ok.sh
    on_fail: nowhere-else
  - id: inputs-nowhere
    prompt: An input from no step.
    inputs: [ghost/notes.md]
  - id: twin
    prompt: The first twin.
  - id: twin
    prompt: The second twin.
  - id: same-names
    prompt: Two exits of one name.
    to:
      - step: start
        name: back
      - step: again
        name: back
  - id: undeclared
    prompt: An input its step does not declare.
    inputs: [start/notes.md]
  - id: missing-file
    prompt: { file: prompts/missing.md }
  - id: missing-script
    script: .sous/scripts/missing.sh
  - id: missing-workflow
    workflow: missing-flow
  - id: itself
    workflow: bad
  - id: ghost-agent
    agent: ghost
    prompt: An agent with no file.
  - id: broken-agent
    agent: broken
    prompt: An agent file that does not parse.
  - id: share-a
    agent: alpha
    session: shared
    prompt: The first of a session two agents share.
  - id: share-b
    agent: beta
    session: shared
    prompt: The second of a session two agents share.
  - id: share-c
    harness: claude
    session: across
    prompt: The first of a session two harnesses share.
  - id: share-d
    harness: codex
    session: across
    prompt: The second of a session two harnesses share.
  - id: nest
    workflow: child
    with:
      other: a value for an input child lacks
  - id: no-input
    prompt: "Use {{nothing}}."
  - id: bad-schema
    prompt: A schema with a keyword outside 7.4.
    outputs:
      out.json:
        description: The output.
        schema:
          type: string
          pattern: "^a"
  - id: bad-model
    prompt: A model Claude Code does not offer.
    model: no-such-model
  - id: bad-effort
    prompt: An effort Claude Code does not offer.
    effort: extreme
EOF
cat >"$W/child.yaml" <<'EOF'
name: child
inputs:
  need: { type: string, required: true }
steps:
  - id: only
    prompt: "Use {{need}}."
EOF
printf -- '---\ndescription: [this does not close\nmodel: : :\n---\nBroken.\n' >"$A/broken.md"
printf -- '---\ndescription: Alpha.\n---\nAlpha.\n' >"$A/alpha.md"
printf -- '---\ndescription: Beta.\n---\nBeta.\n' >"$A/beta.md"
printf '#!/usr/bin/env bash\nexit 0\n' >"$PROJECT/.sous/scripts/ok.sh"
commit_project "the example of 3.1, and a workflow with every problem"

cp "$W/ticket.yaml" "$W/wrap-up.yaml" "$W/bad.yaml" "$W/child.yaml" "$EVIDENCE/"
cp "$A/broken.md" "$EVIDENCE/broken.md"

echo
echo "== check ticket"
sous check ticket >"$EVIDENCE/check-ticket.out" 2>&1
code=$?
cat "$EVIDENCE/check-ticket.out"
same "check ticket exit code" "$code" 0
has "check ticket finds no problem" "$EVIDENCE/check-ticket.out" "No problems."
echo "== check wrap-up"
sous check wrap-up >"$EVIDENCE/check-wrap-up.out" 2>&1
code=$?
cat "$EVIDENCE/check-wrap-up.out"
same "check wrap-up exit code" "$code" 0

echo
echo "== check bad"
sous check bad >"$EVIDENCE/check-bad.out" 2>&1
code=$?
cat "$EVIDENCE/check-bad.out"
echo
same "check bad exit code" "$code" 1
out=$EVIDENCE/check-bad.out
lacks "check bad does not say it found none" "$out" "No problems."

# names <kind of 3.6> <extended regex>: the output has a line that names the problem.
names() {
  if grep -Eq -- "$2" "$out"; then ok "names $1: $(grep -E -- "$2" "$out" | head -1 | cut -c1-150)"; else bad "names $1 (no line matches /$2/)"; fi
}
names "a key the schema does not have, at the top, with the keys it takes" '^The workflow has an unknown key `colour`\. It takes name, description, inputs, context, defaults, place, copy, steps\.$'
names "a key the schema does not have, in a step, with the keys it takes" '^Step unknown-key has an unknown key `colour`\. It takes id, to, .*handoff\.$'
names "a value of the wrong type" '^`max_entries` of step wrong-type must be a whole number'
names "a step with none of the five kind keys" '^Step no-kind has none of prompt, approval, script, run, workflow and parallel\.'
names "a step with two of the five kind keys" '^Step two-kinds has prompt and script\.'
names "a \`to\` that names no step" '^`to` of step to-nowhere names nowhere, which is no step\.'
names "an \`on_fail\` that names no step" '^`on_fail` of step fail-nowhere names nowhere-else, which is no step\.'
names "an \`inputs\` reference that names no step" '^`inputs` of step inputs-nowhere names ghost/notes\.md, and the workflow has no step ghost\.$'
names "a step id used twice" '^Two steps have the id twin\.'
names "two exits of the same name" '^Step same-names has two exits named back\.'
names "a step no exit reaches" '^No exit reaches step bad-effort, so it never runs\.$'
names "a workflow where no path reaches done" '^No path from the first step reaches done'
names "an \`inputs\` reference to a file its step does not declare" '^`inputs` of step undeclared names start/notes\.md, and step start declares no output notes\.md\. It declares plan\.md\.$'
names "a \`{ file }\` text that is not there" '^`prompt` of step missing-file names the file prompts/missing\.md, which is not there\.$'
names "a \`script\` that is not there" '^Step missing-script names the script \.sous/scripts/missing\.sh, which is not there\.$'
names "a nested \`workflow\` that is not there" '^Step missing-workflow runs the workflow missing-flow, which is not in '
names "a workflow that contains itself" '^Step itself runs the workflow bad, and a workflow cannot contain itself'
names "an \`agent\` with no file" '^The agent ghost of step ghost-agent has no file\.'
names "an agent file that does not parse" '/\.sous/agents/broken\.md does not parse'
names "a \`session\` shared by different agents" '^The session shared is shared by steps share-a and share-b, which resolve to the agent alpha on Claude Code and the agent beta on Claude Code\.'
names "a \`session\` shared by different harnesses" '^The session across is shared by steps share-c and share-d, which resolve to a plain session on Claude Code and a plain session on Codex\.'
names "a required input that a \`with\` leaves out" '^`with` of step nest leaves out the input need, which child requires\.$'
names "a \`with\` value for an input the workflow lacks" '^`with` of step nest gives other, which is no input of child\.'
names "a \`{{name}}\` that names no input" '^`prompt` of step no-input uses \{\{nothing\}\}, which is not an input\.'
names "an output \`schema\` keyword outside 7.4" '^The schema of output out\.json of step bad-schema uses the keyword `pattern`'
names "a model the harness does not offer" '^Step bad-model: Claude Code has no model no-such-model'
names "an effort the harness does not offer" '^Step bad-effort: Claude Code has no effort extreme'
# Each step after the loop is one no exit reaches.
for id in unknown-key wrong-type no-kind two-kinds to-nowhere fail-nowhere inputs-nowhere same-names undeclared missing-file missing-script missing-workflow itself ghost-agent broken-agent share-a share-b share-c share-d nest no-input bad-schema bad-model; do
  grep -qx "No exit reaches step $id, so it never runs." "$out" || bad "names step $id as one no exit reaches"
done

finish
