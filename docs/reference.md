# Reference

The details of sous that the [README](../README.md) leaves out. [The design](features/teams/DESIGN.md)
records each choice, and [the schedules design](features/schedules/DESIGN.md) those of schedules.

## Commands

Everything your agent and the page do is a command you can type. `sous help` lists each flag, and
`--help` after any command prints the same list.

| Command | What it does |
| --- | --- |
| `sous run "<prompt>"` | starts one session. `--team a,b` starts a chain of agents |
| `sous run <workflow> --<input> <value>` | starts a workflow |
| `sous status [run] [--tree]` | lists what needs you first, then what runs, or shows one run's thread. `--tree <run>` shows the run and its helpers at every depth, one line each |
| `sous log <run> [-f]` | prints the messages in full, and `-f` follows the run |
| `sous wait <run> [--timeout N]` | waits for the run, and its exit code says why it returned |
| `sous tell <run> [member] "<text>"` | answers a question, or tells members something, also while a turn runs |
| `sous approve <run> [member] [--note "<text>"]` | approves what waits for you |
| `sous join <run> <member>` | opens the member's own session in your terminal |
| `sous stop <run>`, `sous resume <run>` | stops a run and keeps its sessions, and goes on after a stop, a failure or a kill |
| `sous discard <run>` | deletes a run that ended, with its worktrees and branches |
| `sous check <workflow or agent>` | names the problems of a workflow or agent file |
| `sous catalog [--json]` | lists the harnesses ready here with their models and efforts, and the workflows and agents a run here can use |
| `sous serve [--port N] [--no-open]` | opens the page, and fires the schedules while it runs |
| `sous schedule [on\|off <workflow>]` | turns a workflow's schedule on or off in this project, or lists the schedules |
| `sous service install\|uninstall\|status` | installs the service that runs `sous serve` at each login, removes it, or says whether it runs |
| `sous skill install\|uninstall\|status` | copies the sous skill into the skills folder of Claude Code and of Codex, removes it, or says what each holds |

`--json` on `run`, `status`, `wait`, `catalog`, `schedule`, `service` and `skill` prints JSON for an
agent to read.
`--wait` on `run` follows the run and prints its result.

## How a run works

A run is a list of messages and a loop. A member gets a turn when a message waits for it. Its
prompt is the brief, then the messages that wait. The turn runs in the member's own session,
through the Claude Agent SDK on your Claude Code, or through `codex app-server`. When a turn ends
without a handoff, sous tells the member to continue. It never guesses that an agent is done.

Everything is a file under `~/.sous`. Each run has one worker process, and `sous resume` starts a
new one from the files. Between runs, only `sous serve` runs, when you start it or the service
does. It fires the schedules and resumes a run whose worker died.

## Install

You need git, Node.js 22 or newer, and at least one of Claude Code 2.1.330 or newer and Codex
0.169.x, logged in.

```sh
npm install --global @sous-run/cli
sous skill install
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
or on Codex when the member says `harness: codex`.

Member options:

| Option | Meaning |
| --- | --- |
| `agent` | the agent file to use, when it is not the member's name |
| `model`, `effort` | for this member's session. `--set implementer.effort=high` changes it for a run, at `sous run` or `sous resume`, from the member's next turn |
| `harness` | `claude` or `codex`, the program of a member with no agent file. An agent file names its own program, so `sous check` names a `harness` line on its member |
| `fresh` | each handoff to this member starts a new session, so a reviewer never reads its own last review |
| `place` | `worktree` gives the member a worktree of its own |
| `to` | the routes: a list of names, or a map from name to route options |
| `helpers` | `false` keeps the member from starting helpers. They are allowed by default |
| `sous` | the `sous` commands the member may call from its shell, as [the `sous:` line](#the-sous-line) says |

Route options:

| Option | Meaning |
| --- | --- |
| `run` | the command that runs when the handoff is called. It gets the message on stdin and each input as `SOUS_INPUT_<NAME>`. When it fails, its output goes back to the member in the same turn |
| `approval` | on a route to the person: a person must approve, also in a hands-off run |

`sous check <workflow>` names the problems of a file and of its members' agent files before you
run it, such as a bad avatar line. `sous check <agent>` checks one agent file when no workflow has
that name.

`sous catalog` lists what a run here can use, and calls no model:

```text
harnesses
  claude  ready    Claude Code 2.1.330  models: default, sonnet, opus, haiku
                                        efforts: low, medium, high, xhigh, max
  codex   missing  Codex is not installed: no codex program on PATH or in /Users/a/.local/bin.
workflows
  ticket  project  inputs: ticket (required)  members: implementer, reviewer, verifier
          Implement a ticket, with tests that must pass and a fresh review.
agents
  implementer  claude  sonnet  project  Writes the change and its tests.
```

- A harness is `ready` when sous finds its program, the version is one sous supports, and the
  program lists its models. Else it is `missing`, `unsupported` or `failing`, with its problem,
  such as what the program printed when it failed. The catalog starts both programs to read their
  models, so it takes a few seconds.
- Each workflow and agent shows once, with the file `sous run` would use. A workflow is the
  project's, then the home's. An agent is the project's `.claude/agents`, then your Claude Code
  folders, then the project's `.codex/agents`, then `~/.codex/agents`. A workflow file that
  doesn't load or can't be read shows `problem:` or `problems:` under its row, and an agent file
  that doesn't parse shows `problem:` in place of its description, each on one line.
- The project is the current folder, or the run's project in a member's shell.
- `--json` prints `{ harnesses, workflows, agents }`. A harness has `name`, `state`, `version`,
  `problem`, `models` and `efforts`. A workflow has `name`, `scope`, `file`, `description`,
  `inputs` and `members`, and an agent `name`, `harness`, `model`, `scope`, `file` and
  `description`. A workflow that doesn't load has `problems`, and an agent file that doesn't parse
  has `problem`. The catalog exits 0 also when a harness is not ready.

## Settings and place

`--set [<member>.]<key>=<value>` on `sous run` and `sous resume` sets a member's `model`, `effort`
or `harness` for the run, over the member's lines and its agent file:

```sh
sous run --set harness=codex --set effort=high "Port the parser."
sous run ticket --set reviewer.model=opus --ticket TK-142
```

- The form with no member sets a run of one member. sous leaves out the overseer and setup it
  adds, so `--set model=opus` with `--overseer lead` still sets the one member.
- `harness` takes `claude` or `codex`, for a member with no agent file, and only on `sous run`,
  since a session cannot move to another program.
- An effort must be one the program takes. A model must be in the list the program gives, which
  sous reads without calling a model. On Claude Code a name that starts with `claude-` passes.
  Reading the list can hold `sous run` or `sous resume` for up to ten seconds, the time sous gives
  each program to answer. When sous cannot read the list, or the list is empty, it skips the check.
- A wrong setting exits 2 and starts nothing, such as
  `sous: --set model=gpt-9: Claude Code has no model gpt-9. It lists: default, sonnet, opus, haiku.`

`--place worktree|folder` on `sous run` sets where the run works, over the workflow's `place`
line. `worktree` branches from your last commit, so it needs a git repository with a commit.
`folder` works in your checkout. A workflow input named `place` is a problem, since `--place`
could never give it.

## The person

- `sous tell <run> [member] "<text>"` answers a question or tells a member something, also while
  its turn runs. `sous tell <run> a,b "<text>"` tells each of a and b the same text.
- A member may run `sous tell` too, from its shell. Its message names it, so the receiver reads
  "The message below is from lead, which started this run.", or "from lead of run <id>." when
  lead did not start the receiver's run. It never answers an approval. sous refuses a member's
  tell to a member that waits for your approval, and writes nothing.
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
- A Codex member in a git repository can't write the repository's git data from the sandbox. In a
  linked worktree, such as the run's own worktree, that data lies outside the worktree's folder.
  In the project's own folder, Codex keeps `.git` read-only. So each git command that writes, such
  as `git add`, `git commit` or `git branch`, needs an escalated request. Codex's reviewer decides
  each one. A request it refuses doesn't run, and the member reads the refusal. The member's
  system prompt says to ask for escalation on the first try, and names its folder's branch, or
  says that its HEAD is detached.
- Codex gives each session tools for agents of its own, such as `wait_agent`. They don't see sous
  helpers, and a member that waits with `wait_agent` holds its turn, so a helper's message never
  starts its next one. A Codex member that may start helpers reads this in its system prompt, and
  that it ends its turn to wait for a helper.
- sous doesn't open the git data to the sandbox. Your own git runs outside the sandbox, and so do
  sous's and a Claude Code member's, and each follows what those files say. A member that could
  write them could make that git run its hooks, move any branch, or write through a link to any
  of your files.
- A worktree keeps a run's changes off your checkout. It is not a sandbox, and a Claude Code
  member's commands can reach the rest of your machine.
- sous never commits, merges or pushes. A member or a route's command does, on the run's branch.
- `--env-file <path>` reaches each turn and route command. `.sous/secrets.env` reaches route
  commands only, never a session.

To keep a member away from a tool, name it in the agent file's `disallowedTools`, or leave it out
of `tools`.

## The `sous:` line

A member can call `sous` from its shell, as you do. `sous:` at the top of a workflow's frontmatter,
or on a member, sets which commands it may call:

```yaml
sous: false              # no member may call sous, other than help and version
start: scout
team:
  scout:
    sous: [run, status]  # this member may call these two
    to: [done]
  writer:
    to: [done]           # no line of its own, so the top line holds
```

| Value | The member may call |
| --- | --- |
| no key | any command |
| `false` or `[]` | none |
| `[run, status]` | only these |

- The words are `run`, `wait`, `status`, `log`, `tell`, `approve`, `join`, `stop`, `resume`,
  `discard`, `check`, `serve`, `schedule`, `service`, `skill`, `help` and `version`. A word covers
  the command with any subcommand, so `schedule` allows `sous schedule on`. `help` and `version`
  always work.
- A member's own line wins over the top line. A member with no line of its own, the overseer and
  the setup member too, takes the top line. A run from a prompt or from `--team` has no line.
- A helper whose workflow has no top line takes its starter's line.
- `sous check` names a bad line, such as "sous: takes false or a list of sous commands."

sous knows a member by two variables that each turn gets: `SOUS_RUN_ID`, the run's id, and
`SOUS_MEMBER`, the member's name. A refused call exits 2 with "The member triager may call sous
run and sous status. sous discard is not one of them.", or for `false` "The member triager may
not call sous, other than sous help and sous version. sous discard is refused." The run's thread
gets the note "The member triager called sous discard, which its sous: line does not allow. It
may call sous run and sous status."

A run that a member starts with `sous run` is not limited by that member's line. Its members have
the lines of their own workflow. A route's command has `SOUS_RUN_ID` and no `SOUS_MEMBER`, so it
may call any command, and so may the page, which acts for you. When `SOUS_MEMBER` names a run or
member that sous cannot find, the call exits 2 and says to unset `SOUS_MEMBER` and `SOUS_RUN_ID`.

The line keeps a member to its job. It is not a security boundary. A member that unsets
`SOUS_MEMBER` calls `sous` as you. It covers the `sous` command only. `helpers: false` turns off
the `start` tool.

## Helpers and setup

- A member starts a helper with the tool `start`. Its `name` is a saved workflow, an agent, the
  path of a workflow file that ends in `.md`, or neither, for a plain session. A relative path is
  read from the member's folder, and the helper takes the workflow's name. `prompt` is the
  helper's task. A workflow gets it after its brief, and may go without. `inputs` gives a
  workflow's inputs, such as `{"ticket": "TK-142"}`, and a required one with no value stops the
  start. The helper is a run of its own, and its result comes back to the member as a message. Its
  record keeps the team, so a resume works after the file is deleted. `helpers: false` turns the
  tool off for a member.
- `set` on `start` takes the settings of `--set`, as a list, such as
  `["harness=codex", "effort=high"]` or `["reviewer.model=opus"]`. sous checks them at the call,
  so a wrong one starts nothing and the reply says what to fix. `place` takes `worktree` or
  `folder`, and `why` is one line for the person on why this helper.
- A helper's question to you goes to the member that started it, which answers in your place. The
  helper reads "Handed to lead, which started this run and answers in the person's place." and
  waits. The question stays open in the helper's thread, so you may answer it first, and then it
  never goes. A question on a route with `approval: true` waits for you, as in any run.
- A helper keeps its starter's `--hands-off` and `--env-file`, and gets no overseer. In a hands-off
  run, the starter's thread shows each question a helper sent it with the member that answers in
  your place, and the run's result ends with the notes file.
- A helper's message reaches its starter as the helper wrote it. sous puts what happened in the
  turn's note, before "The message below is from p-sonnet.", and ends with a count of the
  member's helpers that still work:

  ```text
  The helper p-sonnet, run H2, is done. 2 of your 3 helpers still work: p-opus, p-codex. The
  message below is from p-sonnet.
  ```

  A helper in a worktree of its own adds "It worked on the branch sous/<id> in <folder>." When a
  helper failed, was stopped, is interrupted or works again, the note says so. When a helper ended
  before it read the starter's last message, the note quotes that message, cut to 200 characters
  and "..." when longer. A helper's question comes with the command that answers it,
  `sous tell <id> "<answer>"`, with the member that asks when the helper has more than one, and
  the count adds "migrator waits for your answer." When you answer the question in the helper's
  thread before the starter's next turn, the note says that the helper got its answer and needs
  none.
- `sous stop <helper>` stops that helper and its own helpers, and tells the member that started
  it: "The helper migrator was stopped before it sent a result." The page's Stop does the same.
  That member no longer waits for it. A resume of the starter's run leaves it stopped, and
  `sous resume <helper>` brings it back. When the starter's run waits for the person, that resume
  sets it going too, and prints "Its starter, fixer of run <id>, goes on." A stop of the
  starter's run stops its helpers and tells nobody. A resume of that run brings back each helper
  that was stopped or interrupted, but none stopped alone and none below one. Nor does it bring
  back any helper below a helper that is done or failed, since their endings would go to a run that
  ended.
- `sous status --tree <run>` prints the run and its helpers at every depth. Each line has the
  helper's name, its harness, model and effort, or its workflow and number of members, and the
  `worktree` mark. A helper whose question went to its starter adds `asks fixer` while it works,
  and `asked fixer` once it ended. Last comes what the run says, cut to 70 characters: its
  question, its result, why it ended, or its task.

  ```text
  20261208-100000-aaaa  running      (claude, worktree): Build the cache.
    20261208-141530-a1b2  done         p-opus (claude opus high, worktree): The proposal is in proposals/opus.md.
    20261208-141531-c3d4  running      fix-loop (workflow fix-loop, 2 members): Fix the flaky test.
      20261208-141532-e5f6  waiting      deep (codex gpt-6) asks fixer: Which log file?
  ```

  `--json` prints a JSON array, one object for each run of the tree, with `id`, `name`, `starter`,
  `depth`, `status`, `kind`, `members`, `place`, `branch`, `folder`, `why`, `asks` and `says`.
  `says` is whole.
- The reply to a start that worked names the helper's run, what it runs with each member's
  program, model and effort, and where it works: "Started the helper p-codex, run
  20261208-141532-e5f6: a plain session on Codex, high, since no workflow or agent is named
  p-codex. It shares your folder /Users/a/shop." It ends with where the result comes.
- A run works in a new worktree, unless its workflow says `place: folder`. A helper works in its
  starter's folder, unless its workflow says `place: worktree`. `--place` on `sous run` and
  `place` on `start` win over the workflow. A member with `place: worktree` gets a worktree of its
  own.
- When a run makes a new worktree and the project has an agent named `setup`, setup runs there
  first and gets the tests to run.
- `copy:` in a workflow or in `.sous/config.json` lists files git ignores to copy into a new
  worktree. `--env-file <path>` reaches each turn and route command. `.sous/secrets.env` reaches
  route commands only.

## Schedules

A workflow runs on a schedule when its frontmatter has an `on:` block:

```md
---
inputs:
  label: { type: string, required: true }
on:
  schedule: "0 * * * *"
  inputs: { label: bug }
  hands_off: true
place: folder
sous: [run, status]
team:
  scout:
    to: [done]
---
Start a ticket run with sous run for each open issue with the label {{label}}.
```

| Key | Meaning |
| --- | --- |
| `schedule` | required. A cron line, in quotes |
| `inputs` | the run's inputs, as `--<input> <value>` gives them. Values are strings, numbers or `true` and `false` |
| `hands_off` | `true` runs it as `--hands-off` |
| `overseer` | an agent that answers in your place, as `--overseer <agent>` |

### The cron line

A cron line has five fields, in the machine's local time: minute (0-59), hour (0-23), day of month
(1-31), month (1-12) and day of week (0-7, where 0 and 7 are Sunday). A field is a list of parts
split on commas. A part is `*`, a number, a range such as `1-5`, or a step such as `*/15` or
`1-30/5`. Names such as `mon` and forms such as `@hourly` are problems. When both day fields are
other than `*`, a day matches when either matches. Quote the line, since YAML reads a value that
starts with `*` as an alias.

`sous check` names the problems of the block. A bad line reads like "on.schedule: the hour field
has 24, and hours go from 0 to 23." It also names a line that matches no time in the next five
years, an input the workflow does not declare, and a required input that `on.inputs` leaves out. A
workflow with a problem in its block does not run by hand either.

A minute in the hour that daylight saving time skips never comes, so it never fires. A minute in
the hour it repeats comes twice, and can fire twice.

### Turning it on

Run `sous schedule on <workflow>` in the project. The project is the folder you're in, as for
`sous run`, and the command takes the workflow's name, never a path. It checks the file's own
problems, the ones a fired run would meet, and exits 1 with them, printed as `sous check` prints
them. A file with no `on:` block exits 1 with "scout has no on: block, so it has no schedule.",
even when it has a required input. Then it prints:

```
The schedule of scout is on in /Users/me/code/app. It runs next at 2026-12-06 16:00.
```

`sous schedule off <workflow>` prints "The schedule of scout is off in /Users/me/code/app." A
workflow in `~/.sous/workflows` has a schedule of its own in each project where you turn it on.

`sous schedule` lists each schedule, then the workflows of this project and of `~/.sous/workflows`
that have an `on:` block and no schedule here, as off. Times are local:

```
triager in ~/code/app, 0 * * * *: on, next at 2026-12-06 16:00. Its last run 20261206-150000-ab12 is running.
scout in ~/code/app, */15 * * * *: on, next at 2026-12-06 16:15. Its last run 20261206-153000-cd34 is done. Skipped 2026-12-06 16:00: Its last run 20261206-153000-cd34 is running.
digest in ~/code/app, 0 9 * * *: held. The on: block of digest changed since it was turned on. Run sous schedule on digest in ~/code/app to accept it.
audit in ~/code/app, 30 2 * * 1: off.
```

Under `--json`, the list prints `{ awake, schedules }`. `awake` is `{ at, url }`, or null when
nothing is awake. Each schedule has `project`, `workflow`, `file`, `cron`, `state` (`on`, `off` or
`held`), `held` with the reason, `next`, `lastRun` as `{ id, status }`, and `lastSkip` as
`{ at, minute, reason }`. `on` and `off` print the one schedule in the same shape.

### When it fires

While `sous serve` runs, it checks the schedules when it starts and 30 seconds after each check
ends, so a schedule fires within 30 seconds of its minute. A fired run is `sous run <workflow>` in
the project, with `on.inputs` as its inputs, and `--hands-off` and `--overseer` when the block sets
them. `sous status <run>` then says "Started by the schedule of scout at 2026-12-06 16:00."

- When `sous serve` wasn't running at several of a schedule's minutes, its next check fires once,
  for the last of them.
- A minute that started before you turned the schedule on never fires, and neither does one that
  passed while it was off or held.
- sous skips a minute while the schedule's own last run is running, waits for you, or is
  interrupted, with a reason such as "Its last run <run> is running." The runs that a fired run
  starts don't count. sous also skips a minute whose run cannot start, with "The run could not
  start:" and the file's problems. It keeps the last 20 skips, and the list shows the last one.

A schedule is held, and fires nothing, while:

- its project folder is gone
- no workflow of its name is in the project or in `~/.sous/workflows`
- its frontmatter cannot be read
- its `on:` block changed since you turned it on. A comment or spacing is not a change. Run
  `sous schedule on <workflow>` again to accept it

It fires at its next minute once the file is back as it was, or once you turn it on again. A
problem elsewhere in the file is not a hold. It is a skip at each minute the schedule matches.

### Awake

`sous serve` writes `~/.sous/serve.json`, with its `pid`, its `url` and a `beat` time, each 30
seconds, and removes it when it stops. The home is awake while the beat is less than 90 seconds
old. When a schedule is on and nothing is awake, `sous schedule` and `sous schedule on` print
"Nothing fires schedules now. Run sous serve, or sous service install to start it at each login."

Two `sous serve` on one home both check the schedules, and a lock keeps each schedule to one run
per minute. A check that fails prints "sous: the round failed: <message>", and the next one runs
as usual. A `schedule-state.json` that cannot be read makes `sous schedule` exit 1 with
"<home>/schedule-state.json cannot be read: <reason>.", and nothing fires until you fix it.

## Recovery

While `sous serve` runs, each check also resumes a run whose worker died. That holds for any run,
whether you typed it, started it on the page, or a schedule fired it.

- sous resumes a run when an earlier check saw it running and this one finds it interrupted.
  `~/.sous/recovery.json` keeps the runs it saw, across a restart of `sous serve` or of the
  machine.
- A worker killed by SIGKILL or SIGHUP, a crash or a power cut leaves its run interrupted. A run
  you stop with `sous stop`, or whose worker gets SIGTERM, as a clean shutdown sends, ends stopped
  and stays stopped. A run that waits for you or failed stays as it is.
- sous resumes a run at most three times, at least a minute apart. Each resume adds the note "The
  run's worker stopped, so sous resumed the run (1 of 3)." After the third, it adds "sous resumed
  this run 3 times after its worker stopped, and stops trying. Run sous resume <run> to try
  again.", and the run stays interrupted.
- A run whose worker died before any check saw it running, or that was interrupted before the
  first check on this home, stays interrupted. `sous resume <run>` goes on with it.
- A resume that fails adds the note "sous could not resume the run: <message>".

## The service

`sous service install` installs a service that runs `sous serve --no-open` at each login, and
starts it now, so the schedules fire whenever you're logged in. It works on macOS and Linux, and
exits 1 elsewhere with "sous service works on macOS and Linux."

| | macOS | Linux |
| --- | --- | --- |
| The service | the launchd agent `run.sous.serve` | the systemd user unit `sous-serve.service` |
| Its file | `~/Library/LaunchAgents/run.sous.serve.plist` | `${XDG_CONFIG_HOME:-~/.config}/systemd/user/sous-serve.service` |
| Its log | `~/.sous/serve.log` | the journal |

- The service runs in your home folder, so its page lists your home folder as the first project.
  It starts again 10 seconds after it fails.
- The file holds the PATH of the shell that ran `sous service install`, and `SOUS_HOME`,
  `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` when that shell sets them. Run
  `sous service install` again after you upgrade `sous` or change your PATH.
- The file holds no token or key. A fired run uses the logins in the folders of Claude Code and
  Codex. If you log in to Claude Code only with `CLAUDE_CODE_OAUTH_TOKEN` in your shell, a fired
  run fails at its first turn, with the login error in its thread.
- When a 0.1.0 service file is still there, install exits 1, changes nothing, and prints the two
  commands that remove it.
- `sous service uninstall` stops the service and removes its file.

`sous service status` prints the file, the PATH it holds, whether the service runs, and whether
`sous serve` is awake:

```
Service file: /Users/me/Library/LaunchAgents/run.sous.serve.plist
PATH: /opt/homebrew/bin:/usr/bin:/bin
Running: yes
sous serve: awake at http://127.0.0.1:4318
```

Under `--json`, install prints `{ file, label, program, path }`, uninstall prints `{ removed }`,
and status prints `{ installed, file, path, running, awake, url, old }`, where `old` is a 0.1.0
service file that is still there, or null.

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
  workflow with its inputs. "Where it works" picks a new worktree or the project folder. It shows
  the workflow's `place` line, else a new worktree.
- A helper's card says why its starter started it, whether it is a plain session, an agent or a
  workflow, each member's program, model and effort, and its folder and branch. A helper's page
  says "Started by lead in run <id>: <why>" in its head. A workflow file outside the workflow
  folders reads "made for this run", and its name is no link.
- A helper that asked its starter shows "Asked lead:" and the question on its card while it runs.
  Needs you lists only the approvals of a helper, since its other questions go to its starter.
  The helper's page says "Waits for lead" in its head, in place of "Needs you", and its box still
  answers the question. In a hands-off run, the thread says "migrator asked you, and lead answers
  in your place, since this run is hands-off."
- In the thread, a message a member sent with `sous tell` names that member, and its run when
  that member did not start this one, in place of "You".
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
- Home has a Next section while a schedule is on or held. It lists each one by its next time, held
  ones last, with its project, its last run, and its last skip or why it is held. It also shows
  when `schedule-state.json` cannot be read. When no service is installed, it says that the
  schedules fire while this `sous serve` runs.
- A workflow whose file passes `sous check` and has an `on:` block has a Schedule section: its cron
  line and what it means in words, its inputs, whether it runs hands-off, its overseer, and a row
  per project. An off row has Turn on, an on row Turn off, and a held row says why, with Turn on
  again and Turn off. The buttons do what `sous schedule on` and `off` do in that project. A
  workflow in `~/.sous/workflows` shows the command to type in a project instead of Turn on.
- A run that a schedule started says so in its head, and links to the workflow.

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
passed. When `sous discard` deletes the run while `sous wait` waits for it, `sous wait` exits 1,
with "sous: Run <id> is gone." on stderr and no JSON under `--json`. When the run waits, the JSON of
`wait` and of `status` holds `question`, and `"approval": true` when the member waits for an
approval.

`sous wait` also exits 3 while the run still runs, as soon as a question waits for the person
anywhere in its tree. That is a question in the run while one of its helpers has not sent its result
back, or an approval in a helper. A helper that waits for the run's answer has not sent its result
back either. With no such helper, `sous wait` returns for the run's own question only once the run
waits, as before. For a helper's approval it prints "It is in run <helper>, a helper of run <run>,
which still runs.", and its JSON holds `helper`, the run to answer. A helper's other questions go to
its starter, so `sous wait` goes on waiting through them. `sous wait` on the helper itself exits 3
while it waits for its starter's answer, since the helper's run waits. It prints the question, then
"It is a question to lead of run <run>, which started this run.", and its JSON holds `to`, the run
and member the question went to.

The skill in [`packages/cli/skill/sous/SKILL.md`](../packages/cli/skill/sous/SKILL.md) tells an
agent how to drive sous: which kind of run to start, one run from start to end, when to answer for
the person, and how to write a workflow and put it on a schedule. It is one file, so an agent that
loads it has all of it.

- `sous skill install` copies the folder to `~/.claude/skills/sous`, or to `skills/sous` in
  `CLAUDE_CONFIG_DIR` when that is set, and to `~/.agents/skills/sous`, where Codex reads. It
  replaces an older copy, and a link to a sous package's skill folder, such as the one 0.1.0 made.
  A place that holds anything else stops the install before it writes.
- A copy keeps working when the package moves, as it does when a version manager switches Node.
  After an upgrade it is the older skill, so `sous run` and `sous status` print one line on stderr
  until you run `sous skill install` again.
- `sous skill status` says what each place holds, and `sous skill uninstall` removes what sous put
  there.

## Files

The home is `~/.sous`, or the folder `SOUS_HOME` names. A relative `SOUS_HOME` is read from the
folder where `sous` starts.

| Path | What it holds |
| --- | --- |
| `config.json` | `claudePath` and `codexPath`, where to find the programs |
| `runs/<run>/` | `run.json`, the record; `messages.jsonl`, the thread; `members.json`, each member's session and turns; `transcripts/`; `worker.log` |
| `worktrees/<run>/` | the run's worktree, on the branch `sous/<run>` |
| `workflows/` | the workflows every project can run |
| `schedule-state.json` | each schedule: its project and workflow, whether it is on, its last run and its last 20 skips |
| `recovery.json` | the runs that recovery saw running, and how often it resumed each |
| `serve.json` | the `pid`, `url` and `beat` of the `sous serve` that runs |
| `serve.log` | what the service printed, on macOS |

sous 0.1.0 kept other files in the same home. This sous leaves them as they are and ignores them.
The [changelog](../CHANGELOG.md) says what changed, and how to stop the 0.1.0 service and
`sous serve` before you upgrade.
