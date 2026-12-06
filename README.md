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

sous gives a task to a team of agents. Each member is a real Claude Code or Codex session. The
members hand the work to each other, your tests check each handoff, and a member asks you when it
needs a decision. The run goes on after you close the terminal, and its work waits for your
review on a branch of its own.

sous is an agent-native CLI. It comes with a skill, so the agent you already work with starts
the runs, waits for them and brings you their questions.

## Why sous

- **A second agent reviews the work.** A reviewer reads each change in a session of its own.
- **Your tests guard each handoff.** When they fail, the work goes back before it moves on.
- **It asks when it needs you.** A run works in the background until a member has a question.
- **Your checkout stays as it is.** Each run works in a git worktree, on a branch of its own.
- **It uses what you have.** Your agent files, your skills, and the Claude Code and Codex logins
  on your machine. There is no service to host and no key to add.

## Get started

You need git, Node.js 22 or newer, and Claude Code 2.1.330 or newer or Codex 0.169.x, logged in.

Install sous, and give its skill to your agent:

```sh
npm install --global @sous-run/cli

# Claude Code
mkdir -p ~/.claude/skills
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.claude/skills/sous

# Codex
mkdir -p ~/.agents/skills
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.agents/skills/sous
```

Then ask your agent, in a project:

```text
Use sous to fix the failing date test, with an implementer and a reviewer.
Run the ticket workflow on TK-142 with sous, and tell me when it needs me.
What are my sous runs doing?
Write a sous workflow for our release notes, with a writer and my approval at the end.
```

Your agent starts the run and tells you its id. It waits in the background, shows you each
question in full, and passes your answer on. It never answers or approves for you. When the run
ends, it reads the result and the diff, and reports what it checked.

To watch the runs yourself, open the page:

```sh
sous serve
```

If you use sous 0.1.0, do the [upgrade steps](CHANGELOG.md#upgrading-from-010) with 0.1.0 first.

## What you get

### One place for what needs you

Home lists each question and each approval, across your projects. Answer in the box, approve, or
send the work back with a note. The run goes on as soon as you answer.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
    <img src="docs/assets/home-light.png" alt="Home: a reviewer's question with an answer box, and a writer's draft with Approve and Send back" width="920">
  </picture>
</p>

### A team you can step into

A run's page draws the team as a graph, with the thread beside it. Click a member to see what it
does now, its agent and its model. Join opens the member's own Claude Code or Codex session in
your terminal, and the run goes on when you leave.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/member-dark.png">
    <img src="docs/assets/member-light.png" alt="A run's page with the reviewer's card open: what it does now, its agent, its model, and the Message and Join buttons" width="920">
  </picture>
</p>

### Three sizes of run

Start one session from a prompt, a team from the names of your agents, or a workflow with its
inputs. Your agent starts the same three through the skill.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/start-dark.png">
    <img src="docs/assets/start-light.png" alt="Start a run: the tabs One session, A team of agents and A workflow, with the workflow's inputs" width="920">
  </picture>
</p>

The page also shows the workflows, agents, skills and MCP servers of your projects, and Cmd+K
searches them and the runs. It works on a phone, in light and dark.

## In detail

### A workflow is one Markdown file

Its frontmatter names the members and the routes between them. Its body is the brief every
member gets.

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

- A member is the agent file of the same name, in `.claude/agents` or `.codex/agents`. One team
  can mix both.
- A member passes the work on with the tool `handoff(to, message)`, and only to the members its
  routes name. A handoff to `done` ends the run with its message as the result.
- `run` on a route names a command that runs at the handoff. On the route to the reviewer it
  runs the tests, and a failure goes back to the implementer in the same turn. On the route to
  `done` it commits the change.
- `fresh: true` gives a member a new session at each handoff, so a reviewer never reads its own
  last review.
- A route to `person` with `approval: true` waits for your approval.

The file lives in `.sous/workflows/` of the project, or in `~/.sous/workflows/` for every
project. The [examples](examples/README.md) have workflows to run and copy.

### Where a run works

A run starts in a new git worktree, on the branch `sous/<run>`, so several runs work on one
project at once. When the project has an agent named `setup`, it runs first in the new worktree
and gets the tests to run. A member starts a helper run for a side task with the tool
`start(name, prompt)`, and the helper's result comes back to it as a message.

### The commands

Everything your agent and the page do is a command you can type.

| Command | What it does |
| --- | --- |
| `sous run "<prompt>"` | starts one session. `--team a,b` starts a chain of agents |
| `sous run <workflow> --<input> <value>` | starts a workflow |
| `sous status` | lists what needs you first, then what runs |
| `sous tell <run> "<text>"` | answers a question, or tells a member something while its turn runs |
| `sous approve <run>` | approves what waits for you, with `--note` to add a note |
| `sous join <run> <member>` | opens the member's own session in your terminal |
| `sous log <run> -f` | follows the run's messages |
| `sous stop <run>`, `sous resume <run>` | stops a run and keeps its sessions, and goes on after a stop, a failure or a kill |
| `sous discard <run>` | deletes a run that ended, with its worktrees and branches |
| `sous check <workflow>` | names the problems of a workflow and of its agent files |
| `sous wait <run>` | waits for the run, and its exit code says why it returned |
| `sous serve` | opens the page at http://127.0.0.1:4318 |

`--json` on `run`, `status` and `wait` prints JSON for an agent to read. For a run that nobody
watches, `--hands-off` has the members decide and note what they assumed, and
`--overseer <agent>` has an agent answer in your place.

### How it works

A run is a list of messages and a loop. A member gets a turn when a message waits for it, and
the turn runs in its own session, through the Claude Agent SDK on your Claude Code, or through
`codex app-server`. When a turn ends without a handoff, sous tells the member to continue. It
never guesses that an agent is done.

Everything is a file under `~/.sous`: each run's record, its thread, its members' sessions and
transcripts, and the worktrees. No service runs between runs. Each run has one worker process,
and `sous resume` starts a new one from the files.

## Documentation

- [The examples](examples/README.md) are workflows to run and copy.
- [The reference](docs/reference.md) has the options of a workflow, the page, the exit codes and
  the files.
- [The design](docs/features/teams/DESIGN.md) says how a run works and records each choice made
  while building it.
- [The changelog](CHANGELOG.md) lists what each version changed.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build sous from source, run its tests and make a
release. sous is developed on macOS, and CI runs the tests on Linux.

## License

Apache-2.0. See [LICENSE](LICENSE). sous started from code that others wrote under the same
license, and [NOTICE](NOTICE) names it.
