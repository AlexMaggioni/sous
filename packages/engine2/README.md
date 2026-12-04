# @sous-run/engine2

The second engine, `sous2`. A run is a team of agent sessions that hand work to each other with
the tool `handoff(to, message)`. `docs/features/teams/DESIGN.md` is the design. This package has
its step 1, the loop, step 2, the person, and step 3, helpers and setup. It does not have the page
yet.

The home is `~/.sous2`, and `SOUS2_HOME` moves it. A run's files are in `<home>/runs/<run>`:

- `run.json`, the record: status, team, brief, folder, options, result or reason. A run lists the
  helpers its members started, and a helper's record names the run and member that started it.
- `messages.jsonl`, the thread: one line per message, per read marker, per failed command, per
  question a hands-off run refused, and per note from sous2, such as a file it could not copy.
- `members.json`, each member's session id, turns, whether a turn runs, whether its cut work goes
  on, whether it waits for its helpers, its own worktree, and whether the person holds its session.
- `transcripts/<member>.jsonl`, what each session said and did.
- `worker.log`, what the worker printed.
- `lock`, there while a process changes the run's files.

Each run has a notes file, `.sous/notes.md` in its folder. Every member's system words name it. A
`.sous/.gitignore` next to it keeps it out of the agents' commits.

## Helpers and setup

- A member starts a helper with the tool `start(name, prompt)`, unless it sets `helpers: false`.
  The name is a saved workflow, an agent, or a plain session. The helper is a run of its own in
  the member's folder, or in a new worktree when its workflow says `place: worktree`. Its result
  comes back to the member as a message from the helper. A member whose turn ends without a
  handoff while its helpers run waits for their messages.
- A member with `place: worktree` works in a worktree of its own, branched from the run's folder
  at its first turn.
- `sous2 run --env-file <path>` gives each turn and route command the file's variables, also
  after a resume. The project's `.sous/secrets.env` reaches route commands only.
- `copy:` in a workflow, or in the project's `.sous/config.json`, copies files git ignores into a
  new worktree.
- When a run makes a new worktree and the project has an agent named `setup`, setup runs there
  first and gets the tests to run. It hands to the person when it cannot.

## Commands

`sous2 help` lists the commands. The person's commands:

- `sous2 tell <run> [member] "<text>"` answers a question, sends a draft back, or reaches a member
  mid-turn. A tell to a stopped run waits for `sous2 resume`.
- `sous2 approve <run>` sends `Approved.` to a route marked `approval: true`.
- `sous2 join <run> <member>` opens the member's session in the terminal. The member goes on with
  `Continue the task.` when the person leaves it.
- `sous2 resume <run>` goes on after a stop or a kill, and `sous2 discard <run>` deletes a run that
  ended, with its worktrees and branches. `stop`, `resume` and `discard` act on the run's helpers
  too, and `sous2 status` lists them under their run.
- `sous2 run --hands-off`, `--overseer <agent>` and `--set <member>.effort=<level>` change who
  answers and how a member runs.

The package depends only on `@sous-run/harnesses`, yaml and smol-toml.

## Files

- `cli.ts`: the commands.
- `runs.ts`: starting a run in its place, and starting and stopping its worker.
- `worker.ts`: `sous2 _worker <run>`. It picks up cut turns, runs the loop and writes how the run
  ended.
- `loop.ts`: who works next, each member's turns, steering, holds, the usage limit, and the rules
  of the tools.
- `helpers.ts`: starting helpers, sending their results to their starters, and the tree of a
  run's helpers.
- `endpoint.ts`: the MCP server that serves the tools handoff and start to each member.
- `words.ts`: every text sous2 sends to an agent.
- `workflow.ts`: the workflow file, the one-prompt team and the `--team` chain.
- `agents.ts`: a member's agent file.
- `store.ts`: the run's files and their lock.
- `place.ts`: the git worktrees a run works in, the copied files and the notes file.
- `env.ts`: the variables of `--env-file` and `.sous/secrets.env`.
- `command.ts`: a route's command, and the program `sous2 join` opens.
- `show.ts`: what status and log print.
- `home.ts`: the home folder and its config.
