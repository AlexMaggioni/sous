---
name: factory
description: Triage one bug ticket, and build it with the ticket team when it is clear
inputs:
  ticket: { type: string, required: true, description: "The ticket's text, or a Linear key such as ENG-12" }
  test: { type: string, default: npm test, description: The command that runs the tests }
place: worktree
start: triager
team:
  triager:
    to: [implementer, done]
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
Build this bug ticket in the current folder, when it is clear enough.

Ticket:
{{ticket}}

When the ticket is a Linear key, such as ENG-12, each member reads it through the Linear tools.

The triager judges whether a developer could build the ticket without asking anyone. A clear ticket
says what is wrong and what the right result is, with an example or an exact rule. When the ticket
is clear, the triager hands its title and text to the implementer. When it is not, the triager
hands to done a message that starts with "Too vague:" and says what a person must add.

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
