# Changelog

## 0.2.0 (unreleased)

A breaking release. A step now does what a session you open by hand does, and the workflow adds
the structure around it. Finish or stop your paused runs before you upgrade, as the last part
says.

### Sessions

- `session(options)` makes a handle for one agent session. Each `send(prompt, options)` on it runs
  a step in that session, so the agent keeps what it saw. `agent()` is one send on a fresh session.
- `fork(options)` on a handle copies its session into a new handle. The two go on apart.
- `room(options)` makes a room of several handles' sessions and starts nothing.
  `<room>.talk({ rounds, goal })` lets them talk in rounds until they agree or a decider decides,
  and can stop after `rounds` with `ended: "paused"` or set a new goal. By default the members
  speak at the same time and hear every message. `turns` and `hears` change both. A later talk
  goes on from the transcript. A member speaks with `say` and ends its turn with `report`.
  `<member>.send(prompt, { in: room })` gives a member text of its own, and its messages join the
  room. The room's words go in each turn's note, apart from the prompt, and the journal row
  records the note. What the script wrote for the room, such as its goal, counts in each turn's
  call hash. The run page shows each talk as a box of its own, with a lane per member and the goal
  it ran with.
- `can` on `session()` and `agent()` is a session's grant: what its agent may do with the sous
  tools. It takes `start`, `say`, `stop` and `run`. Without `can`, a session lists
  `mcp__sous__report` alone, and outside a room it reaches no other session. A fork without its
  own `can` has none of its parent's. `can` stays out of a step's hash.
- `mcp__sous__say` sends a message to the sessions that `can.say` names, one way. Each one reads
  it at the start of its next turn, and that turn's journal row lists it as delivered.
- A `say` to a session outside the grant, or a call to a tool the session does not list, is
  refused with `outside_grant`. A refused call's reply names the sessions the agent can reach, and
  the turn goes on.

### Helpers

- `mcp__sous__start` with `name`, `prompt` and an optional `model` starts a helper: a session of
  the same run, on its parent's program, in its parent's folder. A session lists it when its
  `can.start` is `true` or limits `{ max, model, children }`. A helper's grant is the default one,
  cut down to its parent's, and it may `say` to its parent. `children: true` lets it start helpers
  of its own.
- A `start` with no `start` in the grant is refused with `outside_grant`, one past `max` or with a
  model the grant does not allow with `limit`, and one with a name another session of the run has
  with `name_taken`. A name that is empty or starts or ends with whitespace is refused with
  `bad_arguments`, a `start` from one of the program's own subagents with `subagent`, and one in a
  session where no step runs, such as a joined session of a run with no worker, with `no_step`.
  A `say` to a helper that has ended is refused with `session_ended`.
- A room turn cannot start helpers: a `start` in a turn of a room's talk is refused with
  `outside_grant`, and its reply says why.
- A helper's result, failure or question reaches its parent's queue. A parent that wants the
  results ends its turn with a `working` report, and its next turn reads them. A parent that
  reported `working` and still waits inside its turn, such as on Codex's `clock.sleep`, hears once
  per turn that a message waits. A parent that reported `done` waits for its helpers, and helpers
  end with their parent's step.
- `sous show --json` and `sous step --json` give a helper's `parent`. `sous join` on a helper's
  name opens the helper's session.
- `sous stop <run> --step <lead>` stops a lead and its helpers, while the lead's turn runs or
  while it waits between turns, and pauses the run. `--step <helper>` stops that helper and its
  own helpers alone: its parent reads that it was stopped, and the run goes on. A parent's own
  session may stop its helpers.
- A resumed run starts each helper that had not ended, once, and replays the turns it had. A
  lead's turn that a stop or a crash cut off finds its helpers again.

### How a step runs

- A prompt goes to the program as written. A slash command, a skill or `/goal` runs as it does in
  a session you opened. The step's label is in the system text, not in the prompt.
- On Codex, sous sends `/goal`, `/review`, `/compact`, `/prompts:<name>` and the project's skills
  to what the Codex app server has for each. Any other command fails the step and names it.
- A step runs until its agent reports `done`. The session calls `mcp__sous__report` with a
  status, `done`, `working` or `question`, and on `done` its result. sous gives the program no
  output schema of its own: a result that does not fit the step's `schema` is the call's error, in
  the same turn. `until: "turn"` runs one turn.
- On a step with no schema, a `done` report with no result gives the turn's last text, or `""`
  when the turn wrote none. The report ends the step, which does not fail with
  `AGENT_EMPTY_OUTPUT`.
- `check` runs a command or a function when the agent reports `done`, and sends a failure back to
  the agent in the same session.
- A step's turn ends on its last `mcp__sous__report` call. A turn with no report is never read as
  done. The stop hook refuses its first stop once and the agent goes on in the same turn. A turn
  that still ends with no report gets the status question once, as a turn of its own. A step
  that stays silent then fails with the new recoverable code `NO_REPORT`.
- Every limit is off unless the workflow sets it. `maxTurns` and `maxRepairs` cap a step, and
  `maxRounds` caps a room. `maxRepairs: 0` is allowed, and a turn with no report then fails at
  once.
- A step's turns run in one open program. On Claude Code, a turn that ends with a background task
  still running, such as a shell command, closes the program, and that task does not reach the
  next turn.
- Code steps take an `input` and a `schema`, and give the value in `result`.
- `sous check` checks an agent that an input names, as `agentType: args.planner`, with the value
  given or the input's default.
- A stop closes the step's way in for messages at once, so a message sent after it reaches no
  turn.

### What a step may reach

- Each session of a run gets `SOUS_SESSION_TOKEN` in its program's environment, in place of
  `SOUS_RUN_ID`. Its run id is the part before the first dot. sous reads the token at each
  command. A step reaches its own run and the runs it started, and anything else exits 66 with
  `outside_grant`. A `sous tell` or `sous stop --step` of another session of its run follows its
  grant, and a session may tell or stop its own helpers. A stop, pause, resume, rerun or discard
  of its own run is refused, and so are `sous serve`, `prune`, `gc` and the commands that change a
  schedule, a trigger, the service, an account, the sous skill and hook, or sous itself with
  `sous update`.
- Each agent step runs under its program's sandbox, which keeps it from writing sous's own data in
  the home. Its folder, the home's `requests` folder and the git folder of its repository stay
  writable. A step whose kept-out paths cover one it must write fails before its program starts.
- A sous command in a sandboxed step's shell that writes goes to the run's worker as a signed
  request, and the worker runs it. With no worker to take it, the command exits 66 with
  `no_worker` and says whether it ran.

### The person

- An agent's question no longer goes to the inbox. sous says the agent needs you and gives the
  `sous join` line. `sous answer` and the page refuse such a question. The inbox keeps the
  workflow's own `ask()` and `breakpoint()`.
- `sous join <run> <step>` opens the step's own session in your terminal. When you leave, the step
  goes on in the same session. Nothing else in the run stops while you are in it.
- `ask` is on by default. `ask: false` keeps a step from asking.
- `sous tell` to a step between two turns, such as while its check runs, replies with the
  delivery `queued`. The message waits for the step's next turn, and a step that ends without
  one, such as when its check passes, never reads it.
- `sous join` exits 66 with `join_unserved` when the run's worker runs but could not serve sous's
  tools to the program.
- A message that points at the config file names the one sous reads, under `SOUS_HOME` when it is
  set, where it always named `~/.sous/config.json`.

### Places and resume

- `place: "worktree"` on a session, an `agent()` step or a fork gives it a worktree and a branch of
  its own. When its scope ends, sous commits what is left uncommitted and removes the folder. The
  branch stays.
- A step cut off by a stop, a time limit, the budget, the subscription limit or a kill goes on in
  its own session and folder when the run resumes, in a nested workflow or a worktree too.
- `sous rerun --reuse` and `sous resume --latest` keep a room's turns and a step's later turns
  that did not change, as they keep any other step. These turns had no call path before, so
  each ran again. A run recorded before this change still runs them again once.
- A run whose worker dies, from a crash or a kill, resumes to the journal a run nobody cut off
  would have, compared turn by turn in each session. It holds when the worker dies before a
  turn's report, after the report and before its journal row, while a helper starts, while a
  message is delivered, or while the person is in a joined session. A turn whose row was kept
  never reaches its program again, and a turn cut off before its row runs again and is kept once.
  A helper starts once, and a message reaches each session once, also one that the dying worker
  had stored for some recipients and not yet for the others.
- A resumed run writes each replayed turn of its journal once, under the call index it was
  recorded with. A call that runs live takes an index past the highest recorded one, and a call
  that runs again in place of a failed or paused one keeps that call's index.
- A question or breakpoint that waited when the worker died keeps its id after the resume, and
  the resume takes an answer given while no worker ran.
- `sous stop <run>` also stops the runs its steps started with `sous run`, and the runs those
  started, and the reply's `childRuns` names them. `sous show` lists them as `child run` lines.

### The run page

- A step's panel shows the sous calls its agent made and the recoveries it took, also for a call
  that failed. It lists the subagents the program started by itself, each with its type, what it
  was asked and how it ended, and each message the turn read, in order, with its sender. A `say`
  call names the sessions it went to.
- A session's last call lists each message sent to it that no turn read, with its sender. Once no
  turn can read one, because the run is over or it is a helper's message its parent had not read
  when the parent's step ended, it shows under "Messages no turn read", marked "Read by no turn".
  Any other shows under "Waiting for a turn", marked "Not read yet", whatever the step's status,
  since the session's next send may read it. A subagent that sent a message goes by its type and its id.
- A run lists its child runs.
- A helper's turns show inside the call of the session that started them, one lane per helper,
  and a helper's panel links to that call.
- The turns of one `send()` are one node, and its panel shows each turn as a call. Each agent
  start in the run's event log records `inSend: { send, turn, first }`: the send of its session
  and its turn within that send, both from 1, and the call index of the send's first turn. A
  resumed or replayed run gives each turn the same numbers. Two steps with one label stay apart,
  and a room member's turns stay in their talk.

### Triggers

- `on` in a workflow's meta names a source and its conditions. Once the person types
  `sous trigger on <workflow>`, the service polls the source and starts one run for each item
  that starts to meet every condition, with the event in `args.event`. macOS and Linux only.
- sous ships two sources. `github-pr` watches the open pull requests of a repository with
  `SOUS_GITHUB_TOKEN`, and `linear-issue` watches Linear tickets with `LINEAR_API_KEY`. A source
  of your own is a `.mjs`, `.js`, `.py` or `.sh` file in `.sous/sources/` or `~/.sous/sources/`.
- An item gets one run, ever, across every trigger, workflow and project. sous claims it in
  `items/` with a link only one caller can win, and never removes the claim. A run that fails
  keeps its item, and the person starts it again with `sous rerun`.
- Only the person turns a trigger on, releases one, or starts one item by hand with
  `sous run <workflow> --event <url>`. An agent's `sous trigger on` writes a request and exits 66
  with `trigger_for_people`.
- The page that `sous serve` opens lists an agent's requests with the questions. Its Turn on
  button runs `sous trigger on` as the person, and Drop runs `sous trigger off`.
- `from` says whose items start a run, members by default. `budget`, `maxActive`, `perDay` and
  `burst` limit a trigger, and none is set unless the entry sets it.
- `sous trigger test` polls once and writes nothing. `sous trigger list`, `items`, `release` and
  `off`, and `sous item claim` for a workflow that finds items itself, complete the set.
  `sous check --dry-run --event <url>` runs a dry run on one item.
- `sous check` notes a step that builds a shell command from `args.event.text`, a prompt that
  starts with it, and an agent step with no tools list. `sous guide events` has the rules.
- `sous daemon install` starts the service at login and after a crash, with launchd on macOS and
  a systemd user unit on Linux.

### Examples

- `examples/build` builds one stage of a project from its design. A planner cuts it into tickets,
  each ticket gets an implementer and a reviewer in a worktree of its own and lands as one commit,
  and verifiers prove the stage's gates.
- The ticket example sends the tests' failures and the reviewer's review back to the implementer
  through `check`, in its own session.

### Removed

- `retry()`, `gate()` and `checkpoint()`. A script that calls one fails with what to write
  instead: `check` and `maxTurns` or a loop for the first two, `ask()` for `checkpoint()`.
- The step options `keepSession`, `continue`, `isolation`, `configOptions` and `answeredBy` fail
  the script with a message. Write `session()` and `send()` for the first two, and
  `place: "worktree"` for `isolation`. `isolation: worktree` in an agent's frontmatter reads as
  `place: "worktree"`.
- An `--answers` key of the form `<label> (answer N)` matches nothing, since an agent's question
  has no text answer now.

### Fixed

- After a reboot, a pid that sous saved before it may name another process. sous saved the pid
  alone, so it could show a dead worker as running, keep an agent slot taken, refuse to resume a
  run, or send `sous stop`'s SIGTERM to that other process. sous now saves the boot id with each
  pid, and a pid from another boot counts as gone.
- A service that died just after it started a scheduled run, and came back within the same minute,
  could start the schedule a second time. The service now writes the minute to the disk, and waits
  for the disk, before it starts the run.
- A run started from inside a run's worktree made that worktree a known project, so the service
  started the schedules of its workflow files once more for each such worktree. A folder in the
  home's `worktrees/` is no longer a project, and those an older sous noted are skipped.
- A kill while sous removed a worktree could leave git's note of a folder that was gone, and the
  resume then failed to make the worktree again, so a nested workflow's result came back as
  `null`. A kill partway through could also leave a folder with some files gone, and the resume
  committed that deletion to the branch. sous now moves the folder aside in one rename before it
  deletes it, so a kill leaves the folder whole or gone, and the resume makes the worktree again
  from its branch. A worktree you locked with `git worktree lock` stays as it is.

### Upgrading from 0.1.0

A run paused under 0.1.0 runs its agent steps again after the upgrade, since their hash now holds
`until`. Its code steps and the answers to its `ask()` and `breakpoint()` calls replay. Finish or
stop paused runs before you upgrade, or start them again with `sous rerun`.

## 0.1.0 (2026-11-26)

The first version named sous. The same code shipped before as `orc`, from this repository.

### What it does

- Runs saved JavaScript workflows of agent steps and code steps in the background. A run keeps
  going when the terminal closes.
- Runs each agent step on the Claude Code or Codex installed on the machine, with agents, skills
  and MCP servers from rulesync or from each program's own folders.
- Asks its questions through an inbox, and waits at breakpoints until you approve or send a step
  back with a note.
- Pauses on a failed step and at the subscription limit. `sous resume` goes on and keeps the
  finished steps. The service resumes a run after the limit resets.
- Works in a new worktree and branch per run, in the project folder, or in a scratch folder.
- Starts workflows on a cron schedule, from `sous schedule add` or from a workflow's own meta.
- Checks a workflow without running it, and dry-runs it with stand-in agents.
- Switches the Claude Code account for new runs and for the runs waiting at the limit.
- Installs from npm as `@sous-run/cli`. `sous --version`
  prints the version, and `sous update` installs the latest one with the package manager that
  installed sous.

### Changed since orc

- The command is `sous`. The packages are `@sous-run/cli`, `@sous-run/engine` and `@sous-run/harnesses`, and
  the command line package lives in `packages/cli`.
- The home folder is `~/.sous`, and a project keeps its workflows in `.sous/workflows/`.
- The environment variables start with `SOUS_`: `SOUS_HOME`, `SOUS_PROJECT`, `SOUS_RUN_ID` and
  `SOUS_NOTIFY`, among others.
- Run branches are named `sous/<run>`, and a step's own worktree `sous/<run>-<n>-<label>`.
- A rulesync agent names its default program in a `sous:` block of its frontmatter, as
  `sous: { harness: codex }`. The block was `orc:`.
- `AGENTPRISM_DEFAULT_BACKEND` is gone. A model that names no harness, such as `opus`, always runs
  on Claude Code.
- `ORCHESTRATOR_PERSISTENCE_ROOT` is gone. The command never read it, since it always names the
  folder for its run state.
- sous names itself `sous` to Codex's app server.
- The engine and the harnesses restart their version numbers at 0.1.0.

### Upgrading from orc

sous reads nothing under the old names. To keep your runs, workflows and schedules:

1. Let the runs finish, or stop them. A run that has not finished recorded the old paths, so it
   may not resume after the move. `orc list` shows the runs.
2. Stop the old service: `orc daemon stop`.
3. Move the home folder: `mv ~/.orchestrator ~/.sous`.
4. In each project, rename `.orchestrator/` to `.sous/`. When the project has worktrees from runs,
   run `git worktree repair ~/.sous/worktrees/*` in it, so git finds them at their new path.
5. Rename your environment variables: each `ORC_` becomes `SOUS_`.
6. In your rulesync agents, `.rulesync/subagents/*.md` in each project and in the global rulesync
   folder, rename the `orc:` block of the frontmatter to `sous:`. sous ignores an `orc:` block.
7. Install sous as the README says, then start the new service: `sous daemon start`.

Branches made before the rename keep their `orc/` names. `sous gc` still removes their worktrees
once they are merged.
