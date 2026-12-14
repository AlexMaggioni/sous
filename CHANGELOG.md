# Changelog

## 0.4.0 (unreleased)

A breaking release. A workflow is now a YAML file of steps, and each step says where the work can
go next. Triggers start runs from a clock, a webhook or a service such as GitHub. Teams of members,
`.md` workflows, schedules and the service are gone. Finish your 0.2.0 runs and stop its
`sous serve` before you upgrade, as the last part says.

### What a run is

- A workflow is a YAML file, `.sous/workflows/<name>.yaml` or `.yml` in the project, then in
  `~/.sous/workflows`. It takes `name`, `description`, `inputs`, `context`, `defaults`, `place`,
  `copy` and `steps`. Its JSON Schema ships in `@sous-run/engine` as
  `schema/workflow.schema.json`, so an editor can check the file as you type.
- A step is one of five kinds. An agent step has a `prompt` and runs a Claude Code or Codex
  session. An `approval` step waits for you. A `script` step runs a file of the project, and `run`
  runs a bash line in its place. A `workflow` step runs another workflow with the inputs in
  `with`. A `parallel` step runs its branches at once, each in a worktree of its own.
- A step's `to` lists its exits: a step id, `done`, or a list of `{ step, name, when }`. An agent
  picks an exit by its name when it calls the tool `handoff`. With no `to`, the exit is the next
  step, and after the last step the run is done.
- A step's `handoff` scripts run each time its agent hands off. The first that fails refuses the
  handoff, and the agent reads its output in the same turn. A script step takes `to` when its
  command exits 0 and `on_fail` on any other code. With no `on_fail`, the run is blocked until
  `sous resume`. The project's `.sous/secrets.env` reaches these scripts, and never a session.
- `max_entries` caps how many times a run enters a step. A run that reaches the cap is blocked,
  and `sous resume` allows one more entry.
- `fresh: true` starts a new session at each entry of a step, and steps with the same `session`
  name share one session.
- `context` is the text every agent step gets once per session. `{{name}}` puts an input's value
  in `context`, a prompt, an approval, a `run` line, `args` and `with`. An input can't be named
  `from`, `place` or `set`, since `sous run` takes those as flags.
- An agent asks you with the tool `ask`, where a 0.2.0 member handed to `person`. With
  `--hands-off`, a question gets the reply that nobody is available. With `--overseer <agent>`, a
  session of that agent answers it.
- An agent starts a helper with the tool `start`. It names a saved workflow, an agent, the path of
  a `.yaml` workflow file the agent wrote, or a plain session, and takes `prompt`, `inputs`,
  `set`, `place` and `why`. sous checks the start at the call, so a wrong input or setting starts
  nothing and the reply names the problem. The helper's result comes back as a message. Its
  questions go to the agent that started it, which answers with the tool `tell`, and you can
  answer one first with `sous tell`. To wait for its helpers, an agent ends its turn without a
  handoff, and a handoff stops the helpers that still work. A step's `helpers` is `on` (the
  default), `off`, `ask`, or `{ mode, max, depth }`. `max` caps the helpers of one entry, 8 by
  default, and `depth` caps how deep helpers of helpers go, 2 by default.
- A step's settings come from the step, then its agent file, the workflow's `defaults`, the
  project's `.sous/config.json` and `~/.sous/config.json`, and the first that sets a value wins.
  `--set [<step>.]<key>=<value>` on `sous run` sets `model`, `effort` or `harness` for one run, and
  on `sous resume` it sets `model` or `effort` for the rest of the run. sous checks a model
  against the list its program gives.
- The project's `.sous/config.json` takes `setup` and `teardown`, scripts that sous runs in each
  new worktree, and in a worktree before `sous discard` removes it. They replace the `setup`
  member.
- A turn gets `SOUS_RUN_ID` and `SOUS_ENTRY`, in place of `SOUS_MEMBER`.
- Every session sous starts runs with no permission prompt. Claude Code runs it in
  `bypassPermissions`, and Codex in `agent-full-access`, with no approvals and no sandbox. On
  Codex, a built-in tool in a step's `tools` lists stops nothing. `sous join` opens a session with
  your own settings.

Here is the ticket team of 0.2.0's example:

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

And here it is as steps, with an agent file for each of the three agents:

```yaml
inputs:
  ticket: { type: string, required: true }
context: |
  Implement this ticket: {{ticket}}
steps:
  - id: implement
    agent: implementer
    prompt: Implement the ticket with its tests.
    handoff: [scripts/tests.sh]

  - id: review
    agent: reviewer
    fresh: true
    prompt: Review the change.
    to:
      - step: implement
        when: The change needs work. Your message says what.
      - step: verify

  - id: verify
    agent: verifier
    prompt: Check the change against the ticket.
    to:
      - step: implement
        when: Something the ticket asks for is missing.
      - step: commit

  - id: commit
    script: scripts/commit.sh
```

### The agent file

- An agent is `.sous/agents/<name>.md` in the project or in `~/.sous/agents`, and the same file
  runs on Claude Code and on Codex. Its frontmatter takes `description`, `harness`, `model`,
  `effort`, `skills`, `mcp_servers`, `tools` with `allow` and `deny`, and `avatar`. Its body is the
  role. Its schema ships as `schema/agent.schema.json`.
- An agent file's MCP servers now reach its session, and so do its skills on Claude Code. 0.2.0
  dropped both. `${NAME}` in a server's value is read from the run's environment.
- A name resolves in `.sous/agents`, `~/.sous/agents`, the `.claude/agents` folders, then the
  `.codex/agents` folders, so your Claude Code and Codex agent files still work by name.
- A name with no file is a problem that `sous check` names. 0.2.0 ran it as a plain session. A
  step with no `agent` is a plain session.

### Artifacts

- A step's `outputs` names the files it must save, each with a description, or with a JSON Schema
  for a JSON file. sous refuses the handoff until each file is there and each JSON file matches
  its schema.
- A later step names the files it reads in `inputs`, such as `[plan/plan.md]`, and its message
  says where they are. A script step finds them in `SOUS_FILES`.
- `sous artifacts <run>` lists a run's files, and `sous artifacts <run> <entry> <file>` prints one.
- A run's folder, `~/.sous/runs/<run>`, holds `run.json`, `state.json`, `events.jsonl`, and a
  folder for each entry of each step with the message it got, its transcript, its scripts'
  output, its handoff message and its artifacts.

### The server and its clients

- One server per home answers an API on `127.0.0.1:4318`, serves the page, runs the workers and
  resumes a run whose worker died. The first command that needs it starts it in the background.
  `sous serve` runs it in the terminal and opens the page, and `sous serve --stop` stops it. No run
  stops with it.
- The server writes `~/.sous/server.json` with its address and a token, readable by you alone. A
  client of another version stops the server and starts its own.
- The server sends a desktop notification when a run waits for you, is blocked, is done or
  failed. `"notifications": false` in `~/.sous/config.json` turns them off, and `port` sets the
  port.
- `@sous-run/sdk` is new, with the API's types and a client. `connect()` from
  `@sous-run/sdk/node` finds the server, or starts one.
- `sous mcp` is an MCP server over stdio, for an agent without the skill. Claude Code adds it with
  `claude mcp add sous -- sous mcp`. Its tools are `list_workflows`, `check_workflow`,
  `start_run`, `list_runs`, `get_run`, `wait_run`, `tell_run`, `approve_run`, `stop_run`,
  `resume_run`, `list_artifacts` and `read_artifact`.
- The page draws a run's steps and exits as a graph, with the events beside it. A step's panel
  shows each entry: the message it got, its handoff message, its scripts' output and its files.
  A transcript view and an artifact view are new. An approval has one button per exit, and a box
  for a note. Start begins a workflow with its inputs, or a session from a prompt with an optional
  agent, in a new worktree or in the project's folder.

### Commands

- `sous run "<prompt>" --agent <name>` runs one step of that agent.
- `sous run --place worktree|folder` wins over the workflow's `place`.
- `sous status --tree` shows the frames of workflow steps, parallel steps and helpers.
- `sous log <run> --entry <path>` prints the transcript of one entry, such as `implement.2`.
- `sous tell`, `sous approve` and `sous join` take an entry, such as `review.1`, where they took a
  member. `sous approve --exit <name>` picks the approval's exit.
- `sous wait` and `sous run --wait` exit 6 when the run is blocked.
- `--json` prints the API's answer, so the JSON of `run`, `status` and `wait` changed.
- `sous artifacts`, `sous catalog`, `sous init`, `sous doctor` and `sous mcp` are new.
  `sous catalog` lists the programs with their models, and the workflows, agents, skills and MCP
  servers a run here can use.
  `sous init` writes a working `ticket` workflow with the agents and the test script it uses.
  `sous doctor` says whether git, Node.js, Claude Code, Codex, the home, the server and the skill
  are ready.

### Triggers, connectors and the queue

- A trigger starts a run when something happens. The project's `.sous/triggers.yaml` gives each
  trigger one source: a `clock` line in cron form, a `webhook` a service posts to, or a
  `connector` that polls a service or reads its webhooks. A clock trigger takes the place of
  0.2.0's schedules.
- A trigger's `when` picks the deliveries it takes. Its `inputs` fill the workflow's inputs from
  the delivery with `{{ path }}` templates, and `remote` and `branch` name where the run's
  worktree starts. The run is hands-off, has the delivery in its attached `event.json`, and has
  the title `<trigger>: <the delivery's title>`.
- sous skips a delivery from a bot, one the trigger saw in the last 30 days, and one whose item
  has a run of the trigger that has not ended. `~/.sous/triggers/log.jsonl` gets a line for each
  delivery, with its outcome and why.
- A trigger starts nothing on its own until `sous trigger on` turns it on, on this machine, so a
  committed trigger file runs only where you turn it on. `sous trigger fire` can still start a run
  of a trigger that is off. Triggers work while the sous server runs.
- `report` sends a run's status to a service as it goes: started, waiting, done, failed or
  stopped, and queued when the trigger sets `queued: true`. A connector trigger reports to its
  source when its connector has the verb `report`. `report: none` sends nothing, and
  `report: { to: <connector> }` sends to another service.
- A connector is a Node.js program that answers `describe`, `poll`, `receive` and `report` with
  JSON on stdin and stdout. The new `@sous-run/connector` has the protocol's types,
  `defineConnector`, which makes a connector of one file, and the conformance kit, which runs a
  connector against recorded cases. `@sous-run/connector-github`, `@sous-run/connector-gitlab`,
  `@sous-run/connector-jira`, `@sous-run/connector-linear` and `@sous-run/connector-clickup` are
  new. `sous trigger on` installs an npm connector at the exact version the file names.
- `sous trigger list`, `on`, `off`, `test`, `fire` and `log`, and `sous connector check`, are new.
  `sous trigger test` shows what a delivery would start, and starts nothing. `sous trigger fire`
  takes a delivery through every check now.
- `sous mcp` adds `list_triggers`, `turn_on_triggers`, `turn_off_triggers`, `test_trigger`,
  `fire_trigger`, `read_trigger_log` and `check_connector`. The SDK adds `sous.triggers`, and the
  API adds the calls under `/api/v1/triggers` and the webhook addresses under `/hooks/`.
- For each trigger that is on, `sous doctor` checks that its connectors answer and that
  `~/.sous/secrets.env` has the secrets it names.
- `~/.sous/secrets.env` holds named secrets. A connector gets the ones its trigger lists in
  `secrets`. A step gets the ones listed in its `secrets`, its agent file, the workflow's
  `defaults`, the project's defaults and yours, and sous writes no value into the run's files.
- A workflow's `results` names files its steps save. The run's view and the page show their text,
  and a connector's done report links the result that `report.link` names, `link` by default.
- At most 3 runs of a project work at once. `concurrency` in the project's `.sous/config.json`, or
  in `~/.sous/config.json`, changes the cap, and a trigger's `concurrency` caps its own runs. A
  run past a cap is `queued`, and begins when a slot frees, first in, first out. `sous run` says
  how many runs are ahead of it, `sous status` and the page list it, and `sous stop` takes it out
  of the queue. The queue is `~/.sous/queue.json`.
- `POST /runs` answers `queued: { ahead }` with the id when the run waits for a slot. It also takes
  `from`, `files`, `tags`, `title` and `group`. `GET /runs` filters on `tag=`, and
  `POST /notifications` sends a desktop notification.
- `sous run --from <remote>[/<branch>]` starts the run's worktree from a fetch of the remote's
  branch, or of its default branch.
- `@sous-run/triggers` is the triggers part of the server. `@sous-run/dispatcher` decides which
  queued run begins when. `serve` of `@sous-run/engine` takes `parts`, which add calls, webhooks, a
  tick and doctor checks to the server.

### Removed

- `sous run --team a,b`. Write a workflow of two steps.
- The `sous:` line, which limited the `sous` commands a member could call.
- `.md` workflows. `sous check` and `sous run` on one say "This is a workflow of sous 0.2.0. sous
  now reads YAML workflows made of steps. `sous init` writes an example."
- Schedules: a workflow's `on:` block and `sous schedule`, with the scout examples. A clock
  trigger in `.sous/triggers.yaml` takes their place, with the differences upgrade step 6 names.
- The service, `sous service`. The server starts when a command needs it.
- Members, routes, handoffs to `person`, and `sous tell <run> a,b`.
- `sous version` and `sous --version`.

### Upgrading from 0.2.0

Do these with 0.2.0, before you upgrade:

1. Finish, stop or discard your 0.2.0 runs. This sous doesn't list them.
2. If you ran `sous service install`, run `sous service uninstall`.
3. Stop each `sous serve` that still runs, with Ctrl-C in its terminal.

While a 0.2.0 `sous serve` runs, the new server won't start, and `sous doctor` fails its server
check. Both print the process to stop. If you upgraded first,
`npx @sous-run/cli@0.2.0 service uninstall` still removes the service.

Then:

1. Run `npm install --global @sous-run/cli`, then `sous skill install`, which replaces the skill
   of 0.2.0, and `sous doctor`.
2. Rewrite each `.md` workflow as YAML. A member becomes an agent step, a route becomes an exit, a
   route's `run` becomes a handoff script or a script step, a route with `approval: true` becomes
   an approval step, and the body becomes `context`. `sous check` names what's left.
3. Check that each agent a step names has a file, in `.sous/agents`, `~/.sous/agents`, or your
   `.claude/agents` or `.codex/agents` folders.
4. Rename each input named `from`, which `sous check` now refuses since `sous run --from` is a
   flag. The build example's `from` input is now `since`, so run it with `--since <commit>`.
5. Set `concurrency` in `.sous/config.json` if a project needs more than 3 runs at once. Past the
   cap, a run waits in the queue, and a client of `POST /runs` reads `queued` in the answer.
6. Write each 0.2.0 schedule as a clock trigger, then run `sous trigger on <name>`. Its runs
   differ from a schedule's. A run starts from a fetch of the remote, `origin` unless the
   trigger's `remote` names another, at its default branch unless `branch` names one, so push what
   the run needs first. A workflow with `place: folder` can't start from a trigger, since a run
   from a remote needs a worktree. The run is always hands-off, and has no overseer. A clock skips
   no minute while its last run works. Set `concurrency: 1` on the trigger to make the next run
   wait in the queue while the last one runs. A run that waits for an approval frees its place.
   An edit to the `clock` line counts from the next minute, with no new `sous trigger on`. A
   trigger fires only while the sous server runs, and this sous has no login service, so after
   the machine restarts, a clock fires again once a command such as `sous serve --no-open` starts
   the server.

This sous shares the home, `~/.sous`, with 0.2.0, and reads `claudePath` and `codexPath` from its
`config.json`. It leaves the 0.2.0 runs in `runs/`, their worktrees, their `sous/<run>` branches,
`serve.json`, `schedule-state.json` and `schedules.lock` as they are. Delete them by hand when
you no longer want them.

## 0.2.0 (2026-12-07)

A breaking release. sous is a new engine. It runs a team of agent sessions that hand work to each
other, in place of the JavaScript workflows of steps that 0.1.0 ran. Finish your old runs and stop
the 0.1.0 service before you upgrade, as the last part says.

### What a run is

- A run is a team of real Claude Code or Codex sessions. A member passes the work on by calling the
  tool `handoff(to, message)`. Work moves only on a handoff, and a turn that ends without one is
  told to continue. A handoff to `done` ends the run with its message as the result.
- A run comes in three sizes: one session from a prompt, a chain of agents from `--team a,b`, and
  a workflow file. A workflow is Markdown, `.sous/workflows/<name>.md` in the project, then
  `~/.sous/workflows/<name>.md`. Its frontmatter names the members and the routes between them,
  and its body is the brief every member gets.
- A route can run a command when the handoff is called, with the message on stdin. When the
  command fails, its output goes back to the member in the same turn. A route to the person can
  wait for their approval.
- The person is a member. A member hands to `person` to ask, and the person answers with
  `sous tell`, approves with `sous approve`, or opens the member's own session with `sous join`.
  `--hands-off` has the members decide and note what they assumed, and `--overseer <agent>` lets
  an agent answer in the person's place.
- A member starts a helper with the tool `start(name, prompt)`. The helper is a run of its own,
  and its result comes back to the member as a message.
- A run works in a new worktree on the branch `sous/<run>`, unless its workflow says
  `place: folder`. When the project has an agent named `setup`, setup runs first in each new
  worktree and gets the tests to run.
- A worker process runs each run in the background. `sous resume` goes on after a stop, a failure
  or a kill, with each member's session.
- Members are agent files: `.claude/agents/<name>.md` in the project or the home folder, else
  `.codex/agents/<name>.toml`. A name with no file runs as a plain session.
- An agent file's avatar line, `avatar: { shape: hex, color: teal }`, or
  `avatar = { shape = "hex", color = "teal" }` in a Codex file, sets the agent's avatar on the
  page. Without the line, sous picks one from the name. `sous check` names a bad line.
- A `sous:` line, at the top of a workflow or on a member, sets which `sous` commands a member may
  call from its shell: `false` for none, or a list such as `[run, status]`. A refused call exits 2,
  and the run's thread gets a note. Each turn has `SOUS_RUN_ID` and `SOUS_MEMBER`, which is how
  sous knows the member. A helper whose workflow has no top line takes its starter's line.

### Commands

- `sous run "<prompt>"`, `sous run --team a,b "<prompt>"`, `sous run <workflow> --<input> <value>`,
  with `--wait`, `--json`, `--hands-off`, `--overseer <agent>`, `--set <member>.model=<name>` or
  `<member>.effort=<level>`, and `--env-file <path>`.
- `sous wait <run> [--timeout N] [--json]`. Its JSON holds `question` when the run waits, and
  `"approval": true` when a member waits for an approval.
- `sous status [run] [--json]` and `sous log <run> [-f]`.
- `sous tell <run> [member] "<text>"`, and `sous tell <run> a,b "<text>"`, which tells each of the
  members the same text. The page's thread shows it once.
- `sous approve <run> [member] [--note "<text>"]`, which sends the note after `Approved.` and a
  blank line, and `sous join <run> <member>`.
- `sous stop <run>`, `sous resume <run>` and `sous discard <run>`.
- `sous check <workflow>`, with the problems of its members' agent files, and
  `sous check <agent>` for an agent file when no workflow has that name.
- `sous serve [--port N] [--no-open]`, the page below. While it runs, it fires the schedules and
  resumes a run whose worker died.
- `sous schedule [on|off <workflow>] [--json]`, which turns a workflow's schedule on or off in the
  project of the current folder, or lists the schedules.
- `sous service install|uninstall|status [--json]`, below.
- `sous skill install|uninstall|status [--json]`. `install` copies the skill into the skills folder
  of Claude Code and of Codex, where 0.1.0 made a link, and replaces that link. After an upgrade,
  `sous run` and `sous status` say when the copy is an older skill. The skill is rewritten for the
  new `sous`: which kind of run to start, one run from start to end with its JSON, when to answer
  for the person, and how to write a workflow and put it on a schedule.
- `sous version` and `sous help`. `sous --version` prints the version too, and `--help` or `-h`
  after any command prints the help.

The exit codes of `sous wait` and `sous run --wait` changed: 0 done, 1 failed, 2 a wrong call or
an unknown run, 3 waits for the person, 4 stopped, 5 `--timeout` passed. In 0.1.0, 2 was paused,
3 stopped and 4 waits for an answer. `wait --json` prints
`{ id, status, result, reason, question, approval }`.

### Schedules

- A workflow with an `on:` block runs on a schedule. The block takes `schedule`, a cron line of five
  fields in the machine's local time, and the run's `inputs`, `hands_off` and `overseer`.
  `sous check` names a bad cron line with its field and reason.
- `sous schedule on <workflow>` turns the schedule on in the current folder's project. While
  `sous serve` runs, it checks the schedules each 30 seconds, and a fired run is `sous run` of the
  workflow in that project. `sous status <run>` says which schedule started it.
- sous skips a minute while the schedule's own last run is running, waits for you, or is
  interrupted. The runs that a fired run starts don't count. When `sous serve` was not running
  at several minutes, it fires once, for the last of them. A schedule whose `on:` block changed
  since you turned it on is held until you turn it on again.
- `sous schedule` and `sous schedule on` say when nothing is awake to fire the schedules.
  `sous serve` writes `~/.sous/serve.json` each 30 seconds to say it is awake.
- `sous serve` resumes a run whose worker died, such as from a crash or a power cut, at most three
  times and at least a minute apart, with a note in the run's thread each time. A run you stop
  stays stopped.
- `sous service install` installs a launchd agent on macOS, `run.sous.serve`, or a systemd user
  unit on Linux, `sous-serve.service`, that runs `sous serve --no-open` at each login.
  `sous service uninstall` removes it, and `sous service status` says whether it runs. The file
  keeps the PATH of the shell that installed it and no token. Run `sous service install` again
  after you upgrade sous or change your PATH.
- Three scout examples: a textkit scout that claims the Todo tickets in `tickets/` and starts a
  ticket run for each, and scouts for Linear and for GitHub issues.

### The page

- `sous serve` opens a page of the runs in the browser. Its sidebar has two modes. Run has Home,
  which lists what needs you first, Start a run, and the runs, grouped by status or by project, the
  repository each run works in. Build shows the workflows, agents, skills and MCP servers of your
  projects and your home folder. A click on a group's head folds it, and the page remembers it.
- A run's page is its team as a graph, with the thread beside it, which folds to a thin rail. The
  page reads the run again each second, so a new message, a status change or what a member does
  now shows with no reload.
- The box answers a question, approves, sends the work back with a note, or writes to one member,
  several or `@everyone`, named with @.
- A member's card has Message and Join. Join opens `sous join <run> <member>` in paradev,
  Terminal, iTerm or Ghostty, whichever the machine has. Copy command copies that command.
- Start begins a run of each size, in the folder `sous serve` started in or in the project of an
  earlier run, and opens its page.
- An agent's page shows its avatar, model, effort, tools, MCP servers, the workflows that use it,
  and the `skills:` line of its file. A session loads its skills as before, whatever the line says.
- A skill's page shows its SKILL.md as rendered Markdown. An agent's instructions render the same
  way, where they were plain text.
- Cmd+K (Ctrl+K), or the sidebar's Search row, opens a search of runs, workflows, agents, skills
  and MCP servers. On a desktop, Cmd+B (Ctrl+B) or the sidebar's button hides the sidebar, and the
  browser remembers it.
- Popups, sheets, folds, the sidebar, the thread's fold, page changes, buttons and new messages
  move on short transitions, and reduced motion keeps only the fades. Hovering a link reads its page's data, and a page stays until the next one
  is ready.
- Home lists the schedules that are on or held under Next, by their next time. A workflow whose
  file passes `sous check` and has an `on:` block shows its schedule, with Turn on and Turn off for
  each project. A run that a schedule started says so in its head.
- There is no page for a member's transcript. The page works at 1440 pixels wide and on a phone,
  in light and dark.

### Gone

- JavaScript workflows and their steps: `agent()`, `session()`, `ask()`, `breakpoint()`, code
  steps, replay and dry runs.
- The commands `list`, `show`, `step`, `inbox`, `answer`, `send-back`, `pause`, `rerun`,
  `workflows`, `agents`, `daemon`, `trigger`, `item`, `gc`, `prune`, `account`, `doctor`, `guide`,
  `hook` and `update`, and `sous skill path` and `sous skill check`. `sous tell` with a note sends
  work back, and the page's Send back does the same.
- `sous schedule add` and the schedule in a workflow's meta. A workflow's `on:` block and
  `sous schedule on` take their place, and `sous service` takes the place of `sous daemon`.
- The flags `--place`, `--model`, `--concurrency`, `--budget`, `--event`, `--latest`, `--same`,
  `--dry-run` and `--answers`, `resume --note`, and `status --since` and `--line`, and the `next`
  calls in each JSON reply.
- Agents and MCP servers from rulesync. Generate the agents into `.claude/agents` with
  `npx rulesync generate`.
- The `config.json` keys other than `claudePath` and `codexPath`, notifications, and the home's
  `secrets.env`. A project's `.sous/secrets.env` still reaches the route commands.
- The package `@sous-run/engine`. sous no longer uses it, and it stays on npm at 0.1.0.
  `@sous-run/cli` and `@sous-run/harnesses` are the two packages a release publishes.

### Upgrading from 0.1.0

Do these with 0.1.0, before you upgrade, in this order:

1. Finish, stop or discard your 0.1.0 runs. This sous cannot show, resume or discard them.
2. Run `sous daemon stop`. Then, if you ran `sous daemon install`, run `sous daemon uninstall`.
   `uninstall` stops only a service that launchd or systemd started, not one that
   `sous daemon start` started.
3. Stop each `sous serve` of 0.1.0, with Ctrl-C in its terminal.

A 0.1.0 service or `sous serve` that still runs after the upgrade keeps running the old code, and
this sous has no `daemon` command to stop it. Each hour the old service removes the clean worktrees
in `~/.sous/worktrees` whose branch is merged into the project's branch, in each project a 0.1.0
run used, and deletes the merged `sous/*` branches. A new run's worktree has no commit of its own
at first, so the old service deletes it and its branch, and `sous tell` and `sous resume` then
fail. Stop the old processes by hand:

- `~/.sous/daemon.pid` is a JSON file, and its `pid` field holds the service's process id. The file
  can stay after the service stops, and the system can then give that id to another program. Run
  `ps -p <pid> -o command=` first, and run `kill <pid>` only when it prints a `daemon run` of sous.
- `ps -ax -o pid,command | grep -E '(sous|cli\.js) (daemon run|serve)( |$)'` lists each
  `daemon run` and `serve` of sous. It also finds a sous that runs from a checkout, as
  `node <checkout>/packages/cli/dist/cli.js`. Run `kill <pid>` on each `serve` you started before
  the upgrade, and on each `daemon run`.
- A service file that is still installed starts `sous daemon run` at each login. This sous exits 2
  on that call, and launchd or systemd starts it again every 10 seconds. On macOS, run
  `launchctl bootout gui/$(id -u)/run.sous.daemon` and delete
  `~/Library/LaunchAgents/run.sous.daemon.plist`. On Linux, run
  `systemctl --user disable --now sous.service` and delete
  `${XDG_CONFIG_HOME:-~/.config}/systemd/user/sous.service`. 0.1.0 wrote the file under
  `XDG_CONFIG_HOME` when it was set, and under `~/.config` when it was not. `sous service install`
  refuses while either file is there, and prints the two commands that remove it.

What this sous does with what 0.1.0 left:

- This sous shares the home, `~/.sous`, with 0.1.0. It reads `claudePath` and `codexPath` from
  `config.json`, its own runs under `runs/<id>/run.json` and the `.md` workflows. It leaves every
  other file and folder of 0.1.0 as it is and ignores it: the old runs under `runs/projects/`,
  `records/`, `inbox/`, `logs/`, the old worktrees and their `sous/<run>` branches, the schedules,
  the accounts and the `.js` workflows. Delete them by hand when you no longer want them.
- A name that stands for a `.js` or `.mjs` workflow of 0.1.0 makes `sous run` and `sous check`
  exit 2 with a message that names the file. The examples hold an `.md` workflow for each old
  example.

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
