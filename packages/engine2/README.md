# @sous-run/engine2

The second engine, `sous2`. A run is a team of agent sessions that hand work to each other with
the tool `handoff(to, message)`. `docs/features/teams/DESIGN.md` is the design. This package has
its step 1, the loop, and step 2, the person. It does not have helpers, setup or the page yet.

The home is `~/.sous2`, and `SOUS2_HOME` moves it. A run's files are in `<home>/runs/<run>`:

- `run.json`, the record: status, team, brief, folder, options, result or reason.
- `messages.jsonl`, the thread: one line per message, per read marker, per failed command and per
  question a hands-off run refused.
- `members.json`, each member's session id, turns, whether a turn runs, whether its cut work goes
  on, and whether the person holds its session.
- `transcripts/<member>.jsonl`, what each session said and did.
- `worker.log`, what the worker printed.
- `lock`, there while a process changes the run's files.

Each run has a notes file, `.sous/notes.md` in its folder. Every member's system words name it.

`sous2 help` lists the commands. The person's commands:

- `sous2 tell <run> [member] "<text>"` answers a question, sends a draft back, or reaches a member
  mid-turn. A tell to a stopped run waits for `sous2 resume`.
- `sous2 approve <run>` sends `Approved.` to a route marked `approval: true`.
- `sous2 join <run> <member>` opens the member's session in the terminal. The member goes on with
  `Continue the task.` when the person leaves it.
- `sous2 resume <run>` goes on after a stop or a kill, and `sous2 discard <run>` deletes a run that
  ended, with its worktree and branch.
- `sous2 run --hands-off`, `--overseer <agent>` and `--set <member>.effort=<level>` change who
  answers and how a member runs.

The package depends only on `@sous-run/harnesses`, yaml and smol-toml.

## Files

- `cli.ts`: the commands. `sous2 run`, `tell`, `approve`, `join` and `resume` start the worker
  detached when the run needs one.
- `worker.ts`: `sous2 _worker <run>`. It picks up cut turns, runs the loop and writes how the run
  ended.
- `loop.ts`: who works next, each member's turns, steering, holds, the usage limit, and the
  handoff tool's rules.
- `endpoint.ts`: the MCP server that serves the handoff tool to each member.
- `words.ts`: every text sous2 sends to an agent.
- `workflow.ts`: the workflow file, the one-prompt team and the `--team` chain.
- `agents.ts`: a member's agent file.
- `store.ts`: the run's files and their lock.
- `place.ts`: the git worktree a run works in, and its notes file.
- `command.ts`: a route's command, and the program `sous2 join` opens.
- `show.ts`: what status and log print.
- `home.ts`: the home folder and its config.
