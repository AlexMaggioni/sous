# @sous-run/engine2

The second engine, `sous2`. A run is a team of agent sessions that hand work to each other with
the tool `handoff(to, message)`. `docs/features/teams/DESIGN.md` is the design. This package is
its step 1, the loop. It does not have helpers, approval, join, tell, resume or the page yet.

The home is `~/.sous2`, and `SOUS2_HOME` moves it. A run's files are in `<home>/runs/<run>`:

- `run.json`, the record: status, team, brief, folder, result or reason.
- `messages.jsonl`, the thread: one line per message, per read marker and per failed command.
- `members.json`, each member's session id, turns and whether a turn runs.
- `transcripts/<member>.jsonl`, what each session said and did.
- `worker.log`, what the worker printed.

`sous2 help` lists the commands. The package depends only on `@sous-run/harnesses`, yaml and
smol-toml.

## Files

- `cli.ts`: the commands. `sous2 run` writes the record and starts the worker detached.
- `worker.ts`: `sous2 _worker <run>`. It runs the loop and writes how the run ended.
- `loop.ts`: who works next, each member's turns, and the handoff tool's rules.
- `endpoint.ts`: the MCP server that serves the handoff tool to each member.
- `words.ts`: every text sous2 sends to an agent.
- `workflow.ts`: the workflow file, the one-prompt team and the `--team` chain.
- `agents.ts`: a member's agent file.
- `store.ts`: the run's files.
- `place.ts`: the git worktree a run works in.
- `command.ts`: a route's command.
- `show.ts`: what status and log print.
- `home.ts`: the home folder and its config.
