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
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-B5602A" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-22%2B-7A3A16" alt="Node 22 or newer">
</p>

---

A sous run is a team of agent sessions that hand work to each other. Each member is a real Claude
Code or Codex session. It passes the work on by calling the tool `handoff(to, message)`, and a
handoff to `done` ends the run with its message as the result. A turn that ends without a handoff
is told to continue. The run goes on in the background when you close the terminal, and it works
in a new git worktree, so its changes wait on the branch `sous/<run>` for your review.

```sh
sous run "Fix the failing date test."   # one session in a new worktree
sous run ticket --ticket TK-1           # .sous/workflows/ticket.md, a team with routes
sous status                             # what needs you first, then what runs
sous serve                              # a page to watch and answer the runs
```

## Install

You need git, Node.js 22 or newer, and at least one of these, logged in:

- Claude Code 2.1.330 or newer
- Codex 0.169.x

If you use sous 0.1.0, do the [upgrade steps](CHANGELOG.md#upgrading-from-010) with 0.1.0 first.

```sh
npm install --global @sous-run/cli
sous help
```

`pnpm add --global @sous-run/cli` works too. The package brings a copy of Claude Code with the
Agent SDK. sous never runs that copy. It runs the Claude Code and Codex already on your machine,
or the ones `claudePath` and `codexPath` name in `~/.sous/config.json`.

sous is developed on macOS, and CI runs the tests on Linux. To build it from source, see
[Development](#development).

## A run

A run comes in three sizes:

- `sous run "<prompt>"` runs one session, which hands to `done`.
- `sous run --team implementer,reviewer "<prompt>"` runs a chain of agents. Each hands to the
  next, and the last hands to `done`.
- `sous run <workflow> --<input> <value>` runs a workflow file, `.sous/workflows/<name>.md` in the
  project, then `~/.sous/workflows/<name>.md`.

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
as a plain session. A route's `run` command runs when the handoff is called, with the message on
stdin. When it fails, its output goes back to the member in the same turn. `approval: true` on a
route to the person makes the run wait for your approval. `sous check <workflow>` names the
problems of a file and of its members' agent files before you run it, such as a bad avatar line.
`sous check <agent>` checks one agent file when no workflow has that name.

The person is a member too:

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
and your home folder. A click on a group's head folds it, and the page remembers it. Creating and
editing them come later.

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
passed. The skill in [`packages/cli/skill/sous`](packages/cli/skill/sous/SKILL.md) tells an agent
how to drive sous. Link that folder into `~/.claude/skills/sous` to give it to Claude Code.

## Files

The home is `~/.sous`, or the folder `SOUS_HOME` names.

| Path | What it holds |
| --- | --- |
| `config.json` | `claudePath` and `codexPath`, where to find the programs |
| `runs/<run>/` | `run.json`, the record; `messages.jsonl`, the thread; `members.json`, each member's session and turns; `transcripts/`; `worker.log` |
| `worktrees/<run>/` | the run's worktree, on the branch `sous/<run>` |
| `workflows/` | the workflows every project can run |

sous 0.1.0 kept other files in the same home. This sous leaves them as they are and ignores them.
The [changelog](CHANGELOG.md) says what changed, and how to stop the 0.1.0 service and
`sous serve` before you upgrade.

## Documentation

- [The examples](examples/README.md) are workflows to run and copy.
- [The design](docs/features/teams/DESIGN.md) says how sous works and records each choice made
  while building it.
- [docs/proof](docs/proof/README.md) and [docs/history](docs/history/README.md) record runs of the
  earlier engine and how the code got to its shape.

## Packages

| Package | What it does |
| --- | --- |
| [`packages/cli`](packages/cli) | the `sous` command: runs, their workers, the tools the agents call, and the page |
| [`packages/harnesses`](packages/harnesses) | runs a turn on Claude Code, through the Claude Agent SDK, or on Codex, through `codex app-server` |
| [`packages/view`](packages/view) | the page `sous serve` sends, in React. It is private, and the cli package carries its build |

An architecture test keeps the three in line: what each may import, which outside libraries it uses
and what it exports.

## Development

You need Node.js 22 or newer and pnpm 10:

```sh
git clone https://github.com/AlexMaggioni/sous.git
cd sous
pnpm install
pnpm build
cd packages/cli && pnpm link --global
```

`pnpm link --global` puts this build's `sous` on your PATH. If pnpm asks for a global bin folder,
run `pnpm setup` once and open a new shell. To update the build, run `git pull`, then
`pnpm install` and `pnpm build`.

Run `pnpm test` from the repository root. It builds every package, type-checks them, then runs the
architecture test and every package's tests. It needs no credentials and starts no real agent.
The runs use the fake programs in `test/fakes`. The page's browser stories need Chromium, which
`pnpm --filter @sous-run/cli exec playwright install chromium` installs once. The cli's stories also run on the real `claude`, on
Haiku at low effort, with `SOUS_LIVE=1`. The header of `packages/cli/test/live/stories.test.ts`
shows how.

A release is one version for the two published packages, `@sous-run/cli` and
`@sous-run/harnesses`. Write its section in `CHANGELOG.md` as `## 0.2.0 (unreleased)`, then run
`pnpm release 0.2.0` on `main`. That dates the section, sets the version, commits and tags
`v0.2.0`. Pushing the tag starts `.github/workflows/release.yml`, which runs the tests, publishes
to npm and makes the GitHub release. A version such as `0.2.0-rc.1` goes to npm's `next` tag.

The workflow publishes through npm's trusted publishing, so the repository stores no npm token.
npm only lets a package that exists name its trusted publisher, so a new package's first version
goes out by hand, once, from a machine logged in to npm with an account in the `sous-run` org:

```sh
pnpm install && pnpm build
pnpm release 0.1.0
for name in harnesses cli; do (cd packages/$name && pnpm publish --access public); done
git push origin main v0.1.0
```

Then, on npmjs.com, open each package. Under Settings, add a trusted publisher: GitHub Actions,
the repository `AlexMaggioni/sous`, the workflow `release.yml`. Every later version goes out
through the tag alone.

`pnpm install` points git at the hooks in `.githooks`. The pre-push hook runs `pnpm test` and stops
the push when it fails. [AGENTS.md](AGENTS.md) has the rules for working on the code.

## License

Apache-2.0. See [LICENSE](LICENSE). sous started from code that others wrote under the same
license, and [NOTICE](NOTICE) names it.
