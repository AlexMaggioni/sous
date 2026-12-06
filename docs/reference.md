# Reference

The details of sous that the [README](../README.md) leaves out. `sous help` lists the commands,
and [the design](features/teams/DESIGN.md) records each choice.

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
your home folder, else `<name>.toml` in `.codex/agents/` of the same two. A name with no file runs
as a plain session.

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
| `result` | on a route to `done`: a JSON schema the message must fit, for a caller that reads the result with code |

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

The home is `~/.sous`, or the folder `SOUS_HOME` names.

| Path | What it holds |
| --- | --- |
| `config.json` | `claudePath` and `codexPath`, where to find the programs |
| `runs/<run>/` | `run.json`, the record; `messages.jsonl`, the thread; `members.json`, each member's session and turns; `transcripts/`; `worker.log` |
| `worktrees/<run>/` | the run's worktree, on the branch `sous/<run>` |
| `workflows/` | the workflows every project can run |

sous 0.1.0 kept other files in the same home. This sous leaves them as they are and ignores them.
The [changelog](../CHANGELOG.md) says what changed, and how to stop the 0.1.0 service and
`sous serve` before you upgrade.
