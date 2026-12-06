---
name: sous
description: Start, watch and answer sous runs, and write sous workflow files. sous runs a team of Claude Code and Codex agent sessions in the background on this machine. Use when the user mentions sous, a run or a workflow, asks to run agents in the background, or asks what their runs are doing.
---

# sous

A sous run is a team of agent sessions that hand work to each other with the tool
`handoff(to, message)`. It goes on when this session ends, so trust the run's files, not your
memory of it. `sous help` lists the commands, and `sous status --json` gives each run, what needs
the user first.

## Start a run

- `sous run "<prompt>" --json` runs one session. `--team a,b` runs a chain of agents.
- `sous run <workflow> --<input> <value> --json` runs `.sous/workflows/<name>.md` of the project,
  else `~/.sous/workflows/<name>.md`. It prints `{ "id": ... }` and returns at once.
- Tell the user the run id and what it will do. Its changes land on the branch `sous/<run>`.

## Wait for it

In Claude Code, run `sous wait <run> --json` as a background command, and you are called when it
returns. Elsewhere, run `sous wait <run> --timeout 540 --json`, and call it again while it exits 5.
Never wait with sleep or a loop of `sous status`. The exit code says why it returned: 0 done,
1 failed, 2 wrong call or unknown run, 3 waits for the person, 4 stopped, 5 timeout.

## When it waits for the person

`question` holds what a member asked, as plain text. Show it to the user in full, and pass their
words on with `sous tell <run> [member] "<text>"`. `sous status <run> --json` also gives
`"approval": true` when the run waits for `sous approve <run>`, or for a `tell` that sends the work
back. Never answer or approve with a choice you made. If the user is away, say the run waits for
them, and stop. `sous join <run> <member>` opens the member's session in a terminal, so give that
command to the user to type.

`sous serve` opens a page in the browser where the user sees each run, answers, approves, sends
the work back, stops, resumes and joins a member. When a run waits for the user, give them that
command to type too.

## When it ends

Done means a member handed to done, not that the work is right. Read `result`, `sous log <run>`
and the diff on the run's branch. Report the outcome, the branch, what you checked and what you
did not. A failed run has `reason`, and `sous resume <run>` goes on after a stop, a failure or a
kill. Never merge, push or `sous discard` unless the user asks.

## Write a workflow

Its frontmatter names the members under `team:` and the routes under each member's `to:`, and its
body is the brief. Show the user the file before you save it, then run `sous check <name>` until it
passes.
