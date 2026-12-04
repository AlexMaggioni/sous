---
name: build
description: Build one stage from its design. A planner cuts tickets, a lead builds each with a helper team in its own worktree and lands it, and verifiers prove the gates
inputs:
  design: { type: string, required: true, description: "The stage's design, as text or as the file that holds it" }
  from: { type: string, default: "", description: "The commit the stage's skeleton started from, for the planner's change list" }
  proofs: { type: string, default: proofs, description: "The folder where the verifiers keep each gate's script and evidence" }
place: worktree
start: build-planner
team:
  build-planner:
    to: [lead]
  lead:
    agent: build-lead
    to:
      done: { run: scripts/commit-proofs.sh }
---
Build one stage from its design.

The stage's design, or the file that holds it:

{{design}}

This build keeps no record files, so skip each `handoff`, `plan` and `design` shell command your
instructions name. This brief holds what they would show you. The sous tool `handoff(to,
message)` is not that command: use it to pass the work on.

The build planner cuts the stage into tickets from its design alone. The stage's skeleton started
from this commit, when one is named here: {{from}}. The planner then reads the change list with
`git diff --name-status` from it. It hands the lead the plan:

- each ticket: its id, its title, the ids of the tickets it needs first, the ids of the gates it
  serves, whether it has tests of its own, and its body: what it builds, its files, and its tests
  with what each expects;
- each gate: its id and the gate in the design's own words;
- the command that runs the stage's tests;
- the gaps it had to guess.

The lead builds each ticket with a `build-ticket` helper in a worktree of its own, once the tickets
it needs have landed, and lands it on the run's branch with `scripts/land.sh`. The tickets' tests
run with `$STAGE_TEST`, which the run's `--env-file` sets. Then the lead starts a `verifier` helper
on each gate. Each verifier keeps the gate's script and its evidence in {{proofs}}/. A gate whose
proof failed gets one fix ticket. The lead hands to done the outcome of each ticket and each gate,
and the planner's gaps. That handoff commits {{proofs}}/ on the run's branch.
