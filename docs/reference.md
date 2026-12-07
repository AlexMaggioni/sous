# Reference

The details of sous that the [README](../README.md) leaves out. [The design](features/teams/DESIGN.md)
records each choice.

## Commands

Everything your agent and the page do is a command you can type. `sous help` lists each flag.

| Command | What it does |
| --- | --- |
| `sous run "<prompt>"` | starts one session. `--team a,b` starts a chain of agents |
| `sous run <workflow> --<input> <value>` | starts a workflow |
| `sous status [run]` | lists what needs you first, then what runs, or shows one run's thread |
| `sous log <run> [-f]` | prints the messages in full, and `-f` follows the run |
| `sous wait <run> [--timeout N]` | waits for the run, and its exit code says why it returned |
| `sous tell <run> [member] "<text>"` | answers a question, or tells members something, also while a turn runs |
| `sous approve <run> [member] [--note "<text>"]` | approves what waits for you |
| `sous join <run> <member>` | opens the member's own session in your terminal |
| `sous stop <run>`, `sous resume <run>` | stops a run and keeps its sessions, and goes on after a stop, a failure or a kill |
| `sous discard <run>` | deletes a run that ended, with its worktrees and branches |
| `sous check <workflow or agent>` | names the problems of a workflow or agent file |
| `sous serve [--port N] [--no-open]` | opens the page |

`--json` on `run`, `status` and `wait` prints JSON for an agent to read. `--wait` on `run`
follows the run and prints its result.

## How a run works

A run is a list of messages and a loop. A member gets a turn when a message waits for it. Its
prompt is the brief, then the messages that wait. The turn runs in the member's own session,
through the Claude Agent SDK on your Claude Code, or through `codex app-server`. When a turn ends
without a handoff, sous tells the member to continue. It never guesses that an agent is done.

Everything is a file under `~/.sous`. No service runs between runs. Each run has one worker
process, and `sous resume` starts a new one from the files.

## Install

You need git, Node.js 22 or newer, and at least one of Claude Code 2.1.330 or newer and Codex
0.169.x, logged in.

```sh
npm install --global @sous-run/cli
sous help
```

`pnpm add --global @sous-run/cli` works too. The package brings a copy of Claude Code with the
Agent SDK. sous never runs that copy. It runs the Claude Code and Codex already on your machine,
or the ones `claudePath` and `codexPath` name in `~/.sous/config.json`.

If you use sous 0.1.0, do the [upgrade steps](../CHANGELOG.md#upgrading-from-010) with 0.1.0
first.

## A run

A run comes in three sizes:

- `sous run "<prompt>"` runs one session, which hands to `done`.
- `sous run --team implementer,reviewer "<prompt>"` runs a chain of agents. Each hands to the
  next, and the last hands to `done`.
- `sous run <workflow> --<input> <value>` runs a workflow file, `.sous/workflows/<name>.md` in the
  project, then `~/.sous/workflows/<name>.md`.

A member passes the work on by calling the tool `handoff(to, message)`. A handoff to `done` ends
the run with its message as the result. A turn that ends without a handoff is told to continue.

## A workflow file

A workflow is Markdown. Its frontmatter names the members and the routes between them, and its
body is the brief every member gets:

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
    to: [implementer, done]
---
Implement this ticket: {{ticket}}
```

A member is the agent file of the same name: `<name>.md` in `.claude/agents/` of the project or of
your home folder, else `<name>.toml` in `.codex/agents/` of the same two. A `.md` file runs on
Claude Code and a `.toml` file on Codex. A name with no file runs as a plain Claude Code session,
so a member runs on Codex only when it has a Codex agent file.

Member options:

| Option | Meaning |
| --- | --- |
| `agent` | the agent file to use, when it is not the member's name |
| `model`, `effort` | for this member's session. `--set implementer.effort=high` changes it for a run, at `sous run` or `sous resume`, from the member's next turn |
| `fresh` | each handoff to this member starts a new session, so a reviewer never reads its own last review |
| `place` | `worktree` gives the member a worktree of its own |
| `to` | the routes: a list of names, or a map from name to route options |
| `helpers` | `false` keeps the member from starting helpers. They are allowed by default |

Route options:

| Option | Meaning |
| --- | --- |
| `run` | the command that runs when the handoff is called. It gets the message on stdin and each input as `SOUS_INPUT_<NAME>`. When it fails, its output goes back to the member in the same turn |
| `approval` | on a route to the person: a person must approve, also in a hands-off run |

`sous check <workflow>` names the problems of a file and of its members' agent files before you
run it, such as a bad avatar line. `sous check <agent>` checks one agent file when no workflow has
that name.

## The person

- `sous tell <run> [member] "<text>"` answers a question or tells a member something, also while
  its turn runs. `sous tell <run> a,b "<text>"` tells each of a and b the same text.
- `sous approve <run>` approves what waits for your approval. `--note "<text>"` sends the note
  with it, after `Approved.` and a blank line, and the member reads both as its next prompt.
- `sous join <run> <member>` opens the member's own session in your terminal. The run goes on when
  you leave.
- `--hands-off` has the members decide and note what they assumed, and `--overseer <agent>` lets
  an agent answer in your place.

A worker process runs each run in the background. `sous stop` stops it and keeps the sessions,
`sous resume` goes on after a stop or a kill, and `sous discard` deletes a run that ended, with its
worktrees and branches. The members share the brief and a notes file, `.sous/notes.md`, which
`.sous/.gitignore` keeps out of their commits.

## What members may do

Nobody watches a member, so it never stops at a permission prompt.

- A Claude Code member loads your user, project and local settings. sous turns on Claude Code's
  auto mode when the model offers it, and allows each tool request unless the agent file's
  `tools` or `disallowedTools` refuse the tool.
- A Codex member works in Codex's workspace-write sandbox, with network access off. sous accepts
  its requests to run a command or change a file unless the agent file's tool lists refuse them.
- A worktree keeps a run's changes off your checkout. It is not a sandbox, and a Claude Code
  member's commands can reach the rest of your machine.
- sous never commits, merges or pushes. A member or a route's command does, on the run's branch.
- `--env-file <path>` reaches each turn and route command. `.sous/secrets.env` reaches route
  commands only, never a session.

To keep a member away from a tool, name it in the agent file's `disallowedTools`, or leave it out
of `tools`.

## Helpers and setup

- A member starts a helper with the tool `start(name, prompt)`. The name is a saved workflow, an
  agent, or neither, for a plain session. The helper is a run of its own, and its result comes back
  to the member as a message. `helpers: false` turns the tool off for a member.
- A run works in a new worktree, unless its workflow says `place: folder`. A helper works in its
  starter's folder, unless its workflow says `place: worktree`. A member with `place: worktree`
  gets a worktree of its own.
- When a run makes a new worktree and the project has an agent named `setup`, setup runs there
  first and gets the tests to run.
- `copy:` in a workflow or in `.sous/config.json` lists files git ignores to copy into a new
  worktree. `--env-file <path>` reaches each turn and route command. `.sous/secrets.env` reaches
  route commands only.

## The page

`sous serve [--port N] [--no-open]` opens a page of the runs, at http://127.0.0.1:4318. Its sidebar
has two modes. Run has Home, which lists what needs you first, Start a run, and the runs, grouped
by project or by status. Build shows the workflows, agents, skills and MCP servers of your projects
and your home folder. A click on a group's head folds it, and the page remembers it.

- A run's page is its team as a graph, with the thread beside it. The thread folds to a thin rail,
  and a strip on the graph then shows what needs you, or else the last message. Click a route or a
  member to see only its messages. The page reads the run again each second.
- The box under the thread answers a question, approves, or sends the work back with a note. Else
  it writes to the members you name with @: one, several or `@everyone`.
- A member's card has Message and Join. Join opens `sous join` in paradev, Terminal, iTerm or
  Ghostty, whichever this machine has, and Copy command copies the command. The run's head has
  Stop, Resume and Discard.
- Start begins the three sizes of run: one session from a prompt, a team from agent names, or a
  workflow with its inputs.
- Each agent has an avatar, a shape in a muted color, on the graph, in the thread and in the
  sidebar. `avatar: { shape: hex, color: teal }` in an agent file sets it, or
  `avatar = { shape = "hex", color = "teal" }` in a Codex file. Without the line, sous picks one
  from the name. The shapes are circle, square, hex, blob and drop, and the colors sage,
  lavender, teal, rose, olive, sand, slate and stone.
- A skill's page shows its SKILL.md as rendered Markdown, and an agent's page shows its
  instructions the same way.
- Cmd+K (Ctrl+K) searches runs, workflows, agents, skills and MCP servers by name, title, project
  and description. Enter opens the one you pick. Cmd+B (Ctrl+B) hides the sidebar, and the page
  remembers it.

The page works at 1440 pixels wide and on a phone, in light and dark. Its motion is short, and it
keeps the fades and drops the movement when the system asks for reduced motion.

## From an agent session

An agent starts a run through its shell and waits for it:

```sh
sous run ticket --ticket "Fix the empty count" --json   # prints { "id": ... }
sous wait <run> --json
```

`sous wait` and `sous run --wait` exit 0 when the run is done, 1 when it failed, 2 on a wrong call
or an unknown run, 3 when it waits for the person, 4 when it was stopped, and 5 when `--timeout`
passed. The skill in [`packages/cli/skill/sous`](../packages/cli/skill/sous/SKILL.md) tells an
agent how to drive sous. The installed package carries it, so link it into your agent's skills
folder:

```sh
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.claude/skills/sous   # Claude Code
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.agents/skills/sous   # Codex
```

## Files

The home is `~/.sous`, or the folder `SOUS_HOME` names. A relative `SOUS_HOME` is read from the
folder where `sous` starts.

| Path | What it holds |
| --- | --- |
| `config.json` | `claudePath` and `codexPath`, where to find the programs |
| `runs/<run>/` | `run.json`, the record; `messages.jsonl`, the thread; `members.json`, each member's session and turns; `transcripts/`; `worker.log` |
| `worktrees/<run>/` | the run's worktree, on the branch `sous/<run>` |
| `workflows/` | the workflows every project can run |

sous 0.1.0 kept other files in the same home. This sous leaves them as they are and ignores them.
The [changelog](../CHANGELOG.md) says what changed, and how to stop the 0.1.0 service and
`sous serve` before you upgrade.
