# @sous-run/engine2

The second engine, `sous2`. A run is a team of agent sessions that hand work to each other with
the tool `handoff(to, message)`. Work moves only on a handoff, and a turn that ends without one is
told to continue. `docs/features/teams/DESIGN.md` is the design. This package holds its steps 1
to 4: the loop, the person, helpers and setup, and the page. `sous2 help` lists the commands.

```
pnpm install && pnpm build && alias sous2="node $PWD/packages/engine2/dist/bin.js"
sous2 run "Fix the failing date test."   # one session in a new worktree
sous2 run ticket --ticket TK-1           # .sous/workflows/ticket.md, a team with routes
sous2 status                             # what needs you first, then what runs
sous2 serve                              # the page, at http://127.0.0.1:4318
```

## A run

- The home is `~/.sous2`, and `SOUS2_HOME` moves it. A run's files are in `<home>/runs/<run>`:
  `run.json` (the record), `messages.jsonl` (the thread), `members.json` (each member's session
  and turns), `transcripts/<member>.jsonl`, `worker.log`, and `lock` while a process writes.
- A worker process runs each run in the background. `stop` keeps the sessions, `resume` goes on
  after a stop or a kill, and `discard` deletes a run that ended, with its worktrees.
- The person answers with `tell`, approves a route marked `approval: true` with `approve`, and
  opens a member's own session with `join`. `--hands-off` has members decide and note what they
  assumed, and `--overseer <agent>` lets an agent answer in the person's place.
- The members share the brief and a notes file, `.sous/notes.md`, which `.sous/.gitignore` keeps
  out of their commits.

## Helpers and setup

- `start(name, prompt)` starts a helper: a saved workflow, an agent, or a plain session. It is a
  run of its own, and its result comes back to its starter as a message. `helpers: false` turns
  the tool off for a member.
- A run works in a new worktree, unless its workflow says `place: folder`. A helper works in its
  starter's folder, unless its workflow says `place: worktree`. A member with `place: worktree`
  gets a worktree of its own. When a run makes a new worktree and the project has an agent named
  `setup`, setup runs there first and gets the tests to run.
- `copy:` lists files git ignores to copy into a new worktree. `--env-file` reaches each turn and
  route command. `.sous/secrets.env` reaches route commands only.

## The page

`sous2 serve [--port N] [--no-open]` shows the runs in three groups: what needs you, what runs and
what finished. A run's page is its thread, with each route command under its handoff, a live line
for each turn that runs, the team as a graph, each member's transcript, and a box to tell or answer
a member. Approve, Send back, Stop and Resume run the commands' own code. The page reads the run
files again each second and keeps the reader's place.

## Tests

`pnpm --filter @sous-run/engine2 test` runs the 16 stories of the design on the fake programs in
`test/fakes`, with no credentials. The same stories run on the real `claude`, on Haiku at low
effort, with `SOUS2_LIVE=1`. The header of `test/live/stories.test.ts` shows how.

## Files

`cli.ts` has the commands. `runs.ts` starts a run and its worker, and `worker.ts` is the worker.
`loop.ts` runs the turns and the rules of the tools, which `endpoint.ts` serves over MCP.
`helpers.ts` starts helpers. `words.ts` has every text sent to an agent. `workflow.ts` reads the
workflow file, and `agents.ts` an agent file. `store.ts` keeps the run files under their lock.
`place.ts` makes worktrees, `env.ts` reads the env files, and `command.ts` runs a route's command.
`show.ts` prints status and log. `serve.ts`, `page.ts`, `graph.ts`, `markdown.ts` and `../page/`
make the page. `home.ts` reads the home and its config. The package depends only on
`@sous-run/harnesses`, yaml and smol-toml.
