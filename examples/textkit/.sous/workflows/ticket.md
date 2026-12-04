---
name: ticket
description: Implement a ticket until its tests pass and a reviewer approves, verify it, and commit
inputs:
  ticket: { type: string, required: true, description: What to build or fix }
  test: { type: string, default: npm test, description: The command that runs the tests }
place: worktree
start: implementer
team:
  implementer:
    to:
      reviewer: { run: scripts/tests.sh }
  reviewer:
    fresh: true
    to: [implementer, verifier]
  verifier:
    to:
      implementer: {}
      done: { run: scripts/commit.sh }
---
Implement this ticket in the current folder.

Ticket:
{{ticket}}

The implementer changes the code and the tests, and does not commit. It hands the change to the
reviewer with two or three sentences on what it changed and how it checked it. The handoff runs
the tests with `{{test}}`, and a failure comes back to the implementer in the same turn.

The reviewer reads the change with `git status` and `git diff`, and reads each new file. It hands
the changes the implementer must make back to the implementer, most important first, each in one
sentence that names the file. When the change does what the ticket asks, the tests cover it, and
nothing else broke, it hands the change to the verifier.

The verifier tries each case the ticket names. When a case fails, it hands what it ran and what it
got back to the implementer. When every case passes, it hands to done with each command it ran and
what it printed. That handoff runs the tests again and commits the change on the run's branch.
