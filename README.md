<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-dark.svg">
    <img src="docs/brand/lockup-light.svg" alt="sous" width="300">
  </picture>
</p>

<p align="center">
  Run a team of Claude Code and Codex agent sessions in the background, on your own machine.
</p>

<p align="center">
  <a href="https://github.com/AlexMaggioni/sous/actions/workflows/ci.yml"><img src="https://github.com/AlexMaggioni/sous/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/@sous-run/cli"><img src="https://img.shields.io/npm/v/%40sous-run%2Fcli?color=B5602A" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-B5602A" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-22%2B-7A3A16" alt="Node 22 or newer">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/run-dark.png">
    <img src="docs/assets/run-light.png" alt="A run's page: the team as a graph, the thread beside it, and a reviewer's question that waits for an answer" width="920">
  </picture>
</p>

sous gives a task to a team of agents. Each member is a real Claude Code or Codex session, with
your agent files, your skills and your login. The members hand the work to each other, your tests
can check each handoff, and a member asks you when it needs a decision. The run goes on after you
close the terminal, and its work waits for your review on a branch of its own.

```sh
sous run "Fix the failing date test."   # one session in a new worktree
sous run ticket --ticket TK-1           # a team, from .sous/workflows/ticket.md
sous status                             # what needs you first, then what runs
sous serve                              # a page to watch and answer the runs
```

## Why sous

- **A second agent reviews the work.** One session that writes a change also judges it. In a sous
  team a reviewer reads the change in a session of its own, and `fresh: true` gives it a new
  session at each handoff, so it never reads its own last review.
- **Your tests guard each handoff.** A route between two members can run a command, such as
  `pnpm test`. When the command fails, its output goes back to the member in the same turn, and
  the work does not move on.
- **It runs without you and asks when it needs you.** A worker process runs each run in the
  background. A member that needs a decision hands to you, and `sous status` and the page list
  what waits for you first.
- **Your checkout stays as it is.** A run works in a git worktree of its own, on the branch
  `sous/<run>`, so several runs work on one project at once.
- **It uses what you have.** A member is an agent file in `.claude/agents` or `.codex/agents`, and
  one team can mix both. A workflow is one Markdown file. sous runs the Claude Code and Codex on
  your machine with the logins they have, so there is no service to host and no key to add.

## Quickstart

You need git, Node.js 22 or newer, and at least one of these, logged in:

- Claude Code 2.1.330 or newer
- Codex 0.169.x

```sh
npm install --global @sous-run/cli
```

In a git repository, give a task to one session and follow it:

```sh
cd your-project
sous run "Fix the failing date test." --wait
```

`--wait` follows the run and prints its result. Without it, `sous run` returns at once and the
run goes on in the background. The change is in the worktree `~/.sous/worktrees/<run>`, on the
branch `sous/<run>`.

Give the next task to a team. Each name is an agent file, and a name with no file runs as a plain
session:

```sh
sous run --team implementer,reviewer "Add a --json flag to the export command."
```

Then open the page to watch the runs and answer them:

```sh
sous serve
```

If you use sous 0.1.0, do the [upgrade steps](CHANGELOG.md#upgrading-from-010) with 0.1.0 first.

## What you can do

### Describe a team in one Markdown file

A workflow names the members and the routes between them in its frontmatter. Its body is the
brief every member gets.

```md
---
inputs:
  ticket: { type: string, required: true }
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
Implement this ticket: {{ticket}}
```

```mermaid
flowchart LR
  implementer -- "scripts/tests.sh" --> reviewer
  reviewer --> implementer
  reviewer --> verifier
  verifier --> implementer
  verifier -- "scripts/commit.sh" --> done([done])
```

Save it as `.sous/workflows/ticket.md` in the project, or in `~/.sous/workflows/` for every
project. `sous check` names the problems of the file and of its members' agent files before you
run it.

```sh
sous check ticket --ticket TK-1
sous run ticket --ticket TK-1
```

A member passes the work on with the tool `handoff(to, message)`. Work moves only on a handoff, a
member may hand only to the members its routes name, and a handoff to `done` ends the run with
its message as the result. The [examples](examples/README.md) have workflows to run and copy: a
ticket team, an email sorter that waits for your approval, and a build that starts a helper run
for each ticket.

### Check each handoff with a command

`run` on a route names a command that runs when the member calls the handoff, with the message on
stdin. The command is any program, so it is a gate or an exact action:

- On the route to the reviewer, it runs the tests, and a failure goes back to the implementer in
  the same turn.
- On the route to `done`, it commits, pushes and opens the pull request.

### Answer, approve or step in

You are a member of the team. A member hands to you to ask a question, and a route with
`approval: true` waits for your approval.

```sh
sous status                                # what needs you first, then what runs
sous tell <run> "Only the invoices in the current filter."
sous approve <run> --note "Ship it."
sous join <run> reviewer                   # open the reviewer's own session in your terminal
```

`sous tell` also reaches a member while its turn runs. After `sous join` you talk to the member
in its own Claude Code or Codex session, and the run goes on when you leave. For a run that
nobody watches, `--hands-off` has the members decide and note what they assumed, and
`--overseer <agent>` has an agent answer in your place.

### Watch and answer from a page

`sous serve` opens a page of your runs at http://127.0.0.1:4318.

- Home lists what needs you first, across every project.
- A run's page draws its team as a graph, with the thread beside it. Click a member or a route to
  read only its messages.
- The box under the thread answers a question, approves, or sends the work back with a note. It
  also writes to the members you name with @.
- Start begins a run from a prompt, from agent names or from a workflow with its inputs.
- Join opens a member's session in paradev, Terminal, iTerm or Ghostty.
- Build shows the workflows, agents, skills and MCP servers of your projects and your home
  folder.
- Cmd+K searches the runs and everything in Build.

The page works on a phone, in light and dark.

### Work on a branch of its own

A run starts in a new git worktree, so it never touches the files you have open. When the project
has an agent named `setup`, it runs first in the new worktree and gets the tests to run. `copy:`
in a workflow lists the files git ignores, such as `.env`, to bring into the worktree. A workflow
that should work in the project folder says `place: folder`.

### Start helpers for side tasks

A member starts a helper with the tool `start(name, prompt)`. The name is a saved workflow, an
agent, or neither, for a plain session. The helper is a run of its own, and its result comes back
to the member as a message. The lead of the build example starts one helper run per ticket this
way, each in a worktree of its own.

### Stop a run and go on later

`sous stop <run>` stops a run and keeps its sessions. `sous resume <run>` goes on after a stop, a
failure or a kill, with each member's session, and no message is read twice. `sous log <run> -f`
follows the messages, and `sous discard <run>` deletes a run that ended, with its worktrees and
branches.

### Drive sous from an agent

An agent starts a run through its shell and waits for it:

```sh
sous run ticket --ticket "Fix the empty count" --json   # prints { "id": ... }
sous wait <run> --json
```

The exit code of `sous wait` says why it returned, such as 0 for done and 3 when the run waits
for the person. The skill in [`packages/cli/skill/sous`](packages/cli/skill/sous/SKILL.md) tells
an agent how to start, watch and answer runs. Link that folder into `~/.claude/skills/sous` to
give it to Claude Code.

## How it works

A run is a list of messages and a loop. A member gets a turn when a message waits for it. Its
prompt is the brief, then the messages that wait. The turn runs in the member's own session,
through the Claude Agent SDK on your Claude Code, or through `codex app-server`. sous gives each
member two tools, `handoff` and `start`. When a turn ends without a handoff, sous tells the
member to continue. It never guesses that an agent is done.

Everything is a file under `~/.sous`: the run's record, its thread, each member's session and
transcript, and the worktrees. No service runs between runs. Each run has one worker process, and
`sous resume` starts a new one from the files.

## Documentation

- [The examples](examples/README.md) are workflows to run and copy.
- [The reference](docs/reference.md) has the options of a workflow, where a run works, the page,
  the exit codes and the files.
- [The design](docs/features/teams/DESIGN.md) says how a run works and records each choice made
  while building it.
- [The changelog](CHANGELOG.md) lists what each version changed.

`sous help` lists the commands.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build sous from source, run its tests and make a
release. sous is developed on macOS, and CI runs the tests on Linux.

## License

Apache-2.0. See [LICENSE](LICENSE). sous started from code that others wrote under the same
license, and [NOTICE](NOTICE) names it.
