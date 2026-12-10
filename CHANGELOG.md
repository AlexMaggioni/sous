# Changelog

## 0.3.0 (unreleased)

### Helpers

- The tool `start` takes `inputs`, a workflow's inputs, such as `{"ticket": "TK-142"}`. A required
  input with no value stops the start, and the reply names that input. An input the workflow does
  not have stops it too, and the reply names the inputs the workflow has. An agent or a plain
  session takes no inputs.
- `start` takes the path of a workflow file that ends in `.md`, so a member can write a team for
  one task and start it. A relative path is read from the member's folder. The helper takes the
  workflow's name, which must have only letters, digits, dashes and underscores, or the start is
  refused. The helper's record keeps the team, so a resume works after the file is deleted.
- `prompt` is optional when `start` names a workflow.
- `start` refuses an input it does not have, such as `model`, and names the inputs it has. An input
  given as `null` counts as left out.
- `start` takes `set`, a list of settings such as `["harness=codex", "effort=high"]` or
  `["reviewer.model=opus"]`, `place`, which is `worktree` or `folder`, and `why`, one line for the
  person. sous checks each setting at the call, so a wrong one starts nothing. The description of
  `set` names the harnesses, `claude` and `codex`.
- The reply to a start that worked names the helper's run id, what it runs with each member's
  program, model and effort, and the folder it works in, with its branch when it has one.
- A helper's question to the person goes to the member that started it, which answers in the
  person's place. A question on a route with `approval: true` still waits for the person. The
  question stays open in the helper's thread, so the person may answer it first, and then it is
  never sent on.
- A helper keeps its starter's `--hands-off` and `--env-file`, and no longer gets its starter's
  overseer. In a hands-off run, the starter's thread shows each question a helper sent it with the
  member that answers in the person's place, and the run's result ends with the notes file.
- A helper member's system prompt says its question goes to its starter, and that its result goes
  with a handoff to `done`, not to `person`, since after a handoff to `person` it waits for an
  answer. A helper in a worktree of its own is told to commit there before it hands to `done`.
- A member that may start helpers is told that `sous status --tree <run>` lists them, and how to
  wait for them. It ends its turn with no handoff, and its next turn starts when a helper's
  message comes. A handoff to `person` asks a question, so it is no way to wait. A member that may
  hand to `done` is told that this stops every helper that still works, so it hands to `done` once
  it has the results it needs, or to stop the rest on purpose. The description of `start` says
  the same. Its system prompt's last line says to call handoff once its part is done and none of
  its helpers still works, or once it means to stop the rest.
- A member on Codex that may start helpers is told that Codex's tools for its own agents, such as
  `wait_agent`, do not see sous helpers, so it ends its turn to wait for one.
- A helper's message reaches its starter as the helper wrote it. A note before it says how the
  helper's run is now, such as "The helper p-sonnet, run <id>, is done.". A helper can also have
  failed, be stopped, be interrupted or work again. A done helper in a worktree of its own adds
  its branch and folder.
- When a helper ended before it read its starter's last message, the note quotes that message,
  cut to 200 characters and "..." when longer.
- The note's last sentence counts the member's helpers that still work, such as "2 of your 3
  helpers still work: p-opus, p-codex.", and names each helper that waits for the member's answer.
- When the person answered a helper's question in the helper's thread before its starter's next
  turn, the note says that the helper got its answer and needs none.
- A helper's question comes with the command that answers it, `sous tell <id> "<answer>"`, which
  names the member that asks when the helper has more than one. In a hands-off run the note says
  to decide, write the assumption in the notes, and answer.
- `sous stop <helper>`, and the page's Stop on a helper, tell the member that started it with "The
  helper <name> was stopped before it sent a result.", and the command prints "Its starter, lead
  of run <id>, gets a message that it stopped.". The member no longer waits for that helper. A
  resume of the starter's run leaves it stopped, and `sous resume <helper>` brings it back. A stop
  of the starter's run tells nobody, as before.
- `sous resume <helper>` sets the helper's starter going when its run waits for the person, so the
  helper's ending reaches it without the person's answer, and prints "Its starter, lead of run
  <id>, goes on.". A resume of a tree leaves out each helper below a helper that is done or
  failed, since its ending would go to a run that ended.
- `sous status --tree <run> [--json]` prints the run and its helpers at every depth, one line
  each, with each run's harness, model and effort, or its workflow and number of members, the
  `worktree` mark and the member a question went to. A helper that works "asks" that member, and
  one that ended "asked" it. What the run says is cut to 70 characters. `--json` prints a JSON
  array, one object for each run of the tree, with what the run says whole.
- The skill has a section "Lead with helpers". It tells a member which shape fits the task, what
  each helper runs on, when to share its folder or isolate a helper, how to write the prompt, how
  to wait and answer, and when to ask the person first. Its first table gains a task whose shape
  isn't known yet, and `--place folder`.
- `sous help` says that members call `start(name, prompt, ...)` for helpers.
- The build example's lead is told to wait for its helpers by ending its turn, and to answer a
  ticket helper's question with `sous tell`.

### Messages from members

- A member's `sous tell` is steered into a running turn, as the person's is. The receiver reads
  who sent it, "The message below is from lead, which started this run." or "from lead of run
  <id>.", and the message keeps its sender in `by`.
- sous refuses a member's tell to a member that waits for the person's approval, since only the
  person approves, and writes nothing.
- `sous wait` and `sous run --wait` exit 3 while the run still runs, as soon as a question waits for
  the person anywhere in its tree: the run's own question while one of its helpers has not sent its
  result back, or an approval in a helper. For an approval in a helper, they name the helper's run,
  and the JSON holds `helper`. A helper's question to its starter does not count. `sous wait` on
  the helper itself still exits 3 while it waits for its starter's answer. It prints "It is a
  question to lead of run <id>, which started this run.", and its JSON holds `to`, the run and
  member the question went to.
- `sous status` and `sous log` name the member that sent a tell, as "lead -> migrator", or "lead of
  run <id> -> migrator" when lead did not start the run, in place of "person". A helper's question
  that went to its starter reads "migrator asked lead: ..." in place of "waits for you". A stop of
  that helper gives the reason "Stopped while it waited for lead's answer.".
- `sous status`, `sous status --tree`, `sous stop` and `sous wait` no longer crash when `sous
  discard` deletes a run while they read it. They show the run as they read it, leave it out of
  the list, or say "Run <id> is gone.".
- `sous status` and `sous log` show a helper's brief as from the member that started it, as
  "lead -> migrator", in place of "person".

### Codex members

- A Codex member whose folder is in a git repository reads in its system prompt how to commit. It
  asks for escalated permissions on the first try of each git command that writes, such as
  `git add`, `git commit` or `git branch`. The prompt names the folder's branch, or says that its
  HEAD is detached. It reaches a member in the run's own worktree and one in the project's own
  folder.
- The sandbox did not change. In a linked worktree the git data lies outside the member's folder,
  and in the project's own folder Codex keeps `.git` read-only, so the sandbox lets the member
  write none of it. Codex's reviewer decides each escalated request, and a request it refuses
  doesn't run. sous keeps the git data closed, because git outside the sandbox follows what those
  files say. A member that could write them could make your git run its hooks, move any branch,
  or write through a link to any of your files.

### Settings and place

- `--set` on `sous run` and `sous resume` takes `[<member>.]<key>=<value>`. The form with no member
  sets a run of one member, and leaves out the overseer and setup that sous adds.
- `harness` is a new setting, `claude` or `codex`, for a member with no agent file. A workflow
  sets it with `harness: codex` on the member, `sous run` with `--set harness=codex`, and `start`
  in `set`. `sous check` names a `harness` line on a member with an agent file. `sous resume`
  refuses a harness.
- sous checks `--set model=<name>` against the list the program gives, and exits 2 on a model it
  doesn't list. On Claude Code, a name that starts with `claude-` passes. Reading the list can hold
  `sous run` or `sous resume` for up to ten seconds. When sous can't read the list, or the list is
  empty, it skips the check.
- `sous run --place worktree|folder` sets where a run works, over the workflow's `place` line.
  `--place worktree` needs a git repository with a commit. The page's start request takes `place`
  too.
- A workflow input named `place` is now a problem, since `--place` could never give it. Rename it.

### `sous catalog`

- `sous catalog [--json]` lists the harnesses ready here, each with its version, models and
  efforts, and the workflows and agents a run in this project can use, each once with the file
  `sous run` would pick. It calls no model. It starts both programs to read their models, so it
  takes a few seconds.
- A harness that is not ready shows its problem. A program that fails as sous reads its models
  gives what it printed, and one that gives no list says so after ten seconds.
- A workflow file that doesn't load or can't be read shows `problem:` or `problems:` under its
  row, and an agent file that doesn't parse shows `problem:` in place of its description, each on
  one line.
- In a member's shell, the catalog reads the run's project.
- `sous help` lists `sous catalog`, and drops the line on agent files.

### The page

- A helper's card shows why its starter started it, whether it is a plain session, an agent or a
  workflow, each member's program, model and effort, and its folder and branch. A helper that
  works in its starter's worktree shows the starter's branch, as "sous/<id>, shared with
  <member>".
- A helper's page says "Started by <member> in run <id>: <why>" in its head, and links to the
  starter's run.
- A helper that asked its starter shows "Asked <member>:" and the question on its card while it
  runs. Needs you counts only the approvals of a helper. The helper's own page says "Waits for
  <member>" in place of "Needs you".
- In a hands-off run, the thread names the member that answers a helper's question in the
  person's place.
- The thread names the member that sent a `sous tell`, with its run when that member did not
  start the run, in place of "You". On a helper's page it heads the helper's brief with the member
  that started it.
- A session's card and a member card's Agent row name the program of a session with no agent
  file: "a plain Claude Code session" or "a plain Codex session".
- A workflow file outside the workflow folders reads "made for this run", and its name is no
  link.
- Start has "Where it works", with "A new worktree" and "This folder". It shows the workflow's
  `place` line, else a new worktree, and sends `place` only when you pick one. In a project with
  no git commit it shows "This folder" and says why, since a worktree has nothing to branch from.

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
