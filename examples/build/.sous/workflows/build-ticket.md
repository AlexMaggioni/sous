---
name: build-ticket
description: Build one ticket of a stage in a worktree of its own, tests first, until its reviewer has no blocker left
place: worktree
start: implementer
team:
  implementer:
    to:
      reviewer: { run: scripts/stage-tests.sh }
      done: {}
  reviewer:
    to:
      implementer: {}
      done: { run: scripts/commit-ticket.sh }
---
Build one ticket of a stage. The prompt below this brief, from the build's lead, holds the ticket,
the gates it serves and the stage's design.

This build keeps no record files, so skip each `handoff`, `plan` and `design` shell command your
instructions name. The prompt holds what they would show you. The sous tool `handoff(to, message)`
is not that command: use it to pass the work on.

You work in a worktree of your own, branched from the build's branch. Other tickets are built at
the same time, each in its own worktree. The stage's tests run with the command in `$STAGE_TEST`.

The implementer writes the ticket's tests first and sees each fail for the reason the ticket
expects. Then it writes the code until they pass. It never skips a test, marks it as expected to
fail, or makes it check less. It does not commit. It hands the change to the reviewer with the
files it wrote, the output of the ticket's tests when they first failed, the last line of the test
output, and each interface change or guess. The handoff runs the stage's tests, and a failure
comes back to the implementer in the same turn. When the tests still fail after two real attempts
at the cause, the implementer hands to done a message that starts with "Stuck:" and says why, what
it tried, and whether the design itself stops the ticket.

The reviewer reads the change with `git status` and `git diff`, and changes no file. It hands its
blockers back to the implementer, each with where it is and its evidence. The implementer fixes
each blocker or disputes it with evidence. When no blocker is left, the reviewer hands to done a
message whose first line is the ticket's id and title, such as `T3 Parse the config file`, and
whose next lines hold its warnings. That handoff runs the stage's tests again and commits the
ticket's work, and the lead lands it.
