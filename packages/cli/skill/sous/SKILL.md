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

`sous: [run, status]` on a member, or at the top, lets it call only those `sous` commands from its
shell, and `sous: false` none. No line means any command. `sous help` and `sous version` always
work. A member with no line of its own takes the top line. When you are a member and a `sous`
command exits 2 with a message that starts "The member <name> may", your line refuses it. Work
without it, and never unset `SOUS_MEMBER` or `SOUS_RUN_ID` to get past it.

## Run it on a schedule

An `on:` block makes a workflow fire on a cron line, in the machine's local time. Quote the line:

```yaml
on:
  schedule: "0 * * * *"   # minute hour day-of-month month day-of-week, numbers only
  inputs: { label: bug }  # the run's inputs
  hands_off: true         # nobody is there to answer
```

Run `sous schedule on <name>` in the project to turn it on, `sous schedule off <name>` to turn it
off, and `sous schedule` to list each schedule with its next time, last run and last skip. A
schedule fires only while `sous serve` runs. When the command says "Nothing fires schedules now",
tell the user to run `sous serve`, or `sous service install` to start it at each login. Install the
service only when the user asks.

A scout is a workflow on a schedule that finds work and starts a run for each item with
`sous run <workflow> --ticket "<text>"`. Give it `place: folder` and `sous: [run, status]`, and
`hands_off: true` in its `on:` block. Have it claim each item before it starts the run, such as by moving a ticket
to In Progress, so the next scout leaves it. The `examples/` folder of the sous repository has
three scouts, for a folder of tickets, Linear and GitHub.
