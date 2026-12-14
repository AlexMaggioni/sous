# Reference

The details of sous that the [README](../README.md) leaves out. [The design](features/steps/DESIGN.md)
records each choice and the reason for it. This file writes the home folder as `~/.sous`.
`SOUS_HOME` names another one.

## Commands

`sous help` prints this list, and `--help` or `-h` after any command prints it too. A command works
on the project in the folder you type it in, and calls the server of the home (see
[The server](#the-server)).

| Command | What it does |
| --- | --- |
| `sous run <workflow> [--<input> <value>]...` | Starts a workflow, by its name or its file. |
| `sous run "<prompt>" [--agent <name>]` | Starts a run of one agent step. |
| `sous status [<run>] [--tree]` | Lists what needs you first, then what runs, or shows one run. |
| `sous log <run> [-f] [--entry <path>]` | Prints the run's events in full, or the transcript of one entry. |
| `sous wait <run> [--timeout N]` | Waits for the run. Its exit code says why it returned. |
| `sous tell <run> [<entry>] "<text>"` | Answers a question or steers a turn. |
| `sous approve <run> [<entry>] [--exit <name>] [--note "<text>"]` | Picks an exit of the approval that waits. |
| `sous artifacts <run> [<entry> <file>]` | Lists the run's artifacts, or prints one. |
| `sous join <run> [<entry>]` | Opens the entry's session in your terminal. |
| `sous stop <run>` | Stops the run. Its folder and its sessions stay. |
| `sous resume <run> [--set <setting>]...` | Starts a stopped, failed, interrupted or blocked run again. |
| `sous discard <run>` | Deletes a run that does not run, with its worktree and its branch. |
| `sous check <workflow or agent>` | Names the problems and the warnings of a file. |
| `sous catalog` | Lists what a run here can use. |
| `sous init` | Writes a working example workflow into the project. |
| `sous doctor` | Says whether this machine is ready to run. |
| `sous trigger list [--json]` | Lists the project's triggers, on or off, with each webhook's address and last log line. |
| `sous trigger on <name>... \| --all` | Turns triggers on for this machine, and installs their npm connectors. |
| `sous trigger off <name>... \| --all` | Turns triggers off on this machine. |
| `sous trigger test <name> [--delivery <id> \| --file <path>] [--json]` | Shows what a delivery would do. It starts nothing. |
| `sous trigger fire <name> [--delivery <id> \| --file <path>]` | Takes a delivery through every check now, and starts a run when it passes. |
| `sous trigger log [<name>] [--limit N] [--json]` | Prints the delivery log, newest last, with each run's status now. |
| `sous connector check <path> [--json]` | Runs the conformance kit on a connector folder and its recordings. |
| `sous serve [--port N] [--no-open] [--stop]` | Runs the server and opens the page, or stops the server. |
| `sous mcp` | An MCP server over stdio, for an outside agent. |
| `sous skill install\|uninstall\|status` | Installs, removes or shows the sous skill of Claude Code and Codex. |
| `sous help` | Prints the list. |

### Options

| Option | Command | What it does |
| --- | --- | --- |
| `--wait` | run | Waits for the run, and exits as `sous wait` does. |
| `--json` | run, status, wait, artifacts, check, catalog, doctor, skill, trigger list, test and log, connector check | Prints the API's answer as JSON. |
| `--hands-off` | run | A question of a step gets the reply that nobody is available. |
| `--overseer <agent>` | run | Sends each question of a step to a session of this agent, which answers it. |
| `--set <setting>` | run, resume | `[<step>.]<key>=<value>` for the rest of the run, such as `build.effort=high`. The key is `model` or `effort`, or `harness` on run. Give it once per setting. |
| `--place <place>` | run | `worktree` for a worktree of the run's own, `folder` for the project folder. |
| `--env-file <file>` | run | A file of variables for the run's environment. |
| `--from <remote>` | run | Starts the run's worktree from the remote's default branch, or `--from <remote>/<branch>` from that branch. The part before the first `/` is the remote when it is a name of letters, digits, `.`, `_` and `-`, other than `.` and `..`, and a branch follows the `/`. Any other word, such as `./mirror.git`, `/srv/app.git` or `origin/`, is a remote whole. |
| `--timeout N` | wait, run --wait | The most seconds to wait. |
| `--agent <name>` | run | The agent that takes the prompt. |
| `--tree` | status | Shows the frames of the workflow steps, the parallel steps and the helpers. |
| `-f` | log | Follows the events, or the transcript, while the run runs. |
| `--entry <path>` | log | Prints the transcript of one entry, such as `build.1`. |
| `--exit <name>` | approve | The exit to take. Left out, the approval's first exit. |
| `--note "<text>"` | approve | A note for the step the exit goes to. |
| `--port N` | serve | The port. Left out, the port of `~/.sous/config.json`. |
| `--no-open` | serve | Leaves the page closed. |
| `--stop` | serve | Stops the server of this home. Its runs go on. |
| `--project <path>` | trigger | The project folder. Left out, the folder sous runs in. |
| `--all` | trigger on, off | In place of names: on turns on every trigger of the file, and off turns off every trigger of the project that is on. |
| `--delivery <id>` | trigger test, fire | The id of a saved delivery of the trigger. |
| `--file <path>` | trigger test, fire | A delivery as a JSON file of at most 1 MB, sent whole. |
| `--limit N` | trigger log | The most lines, the newest. Left out, 50. The server gives 500 at most. |

An option takes its value as `--name value` or `--name=value`, and `--` ends the options. The
refusals are "--x takes no value.", "--x needs a value." and "Unknown option --x.".

### Exit codes

A command exits 0 when it worked, 1 when it failed and 2 on a wrong call. A wrong call prints
`sous: ` and a sentence. It covers an unknown command or option, a missing value, a call the server
answered with 400, and a run that does not exist, where " sous status lists the runs." follows the
sentence. `sous check` also exits 1 when the file has a problem, and `sous doctor` when a check
fails. `sous trigger fire` exits 1 when the delivery's outcome is `failed`, and `sous connector
check` when a check or a case fails or the kit cannot run the connector.

`sous wait` and `sous run --wait` exit by how the run is:

| Code | The run |
| --- | --- |
| 0 | is done. The command prints its result. |
| 1 | failed, or was interrupted. |
| 2 | (a wrong call) |
| 3 | waits for you. The command prints what waits. |
| 4 | was stopped. |
| 5 | still runs or waits for a slot, and the timeout passed. |
| 6 | is blocked. |

### sous run

The first word names a workflow when it is the name of a workflow in the project's
`.sous/workflows` or in `~/.sous/workflows`, or the path of a file that exists and has a slash or
ends in `.yaml` or `.yml`. Any other first word starts a prompt, and the words after it join it
with spaces. A workflow takes its inputs as options: `sous run ticket --ticket "TK-142"`. A prompt
run is one agent step named `main`.

The command prints the run's id, such as `20261210-101500-3f9a`, or `{"id": ...}` with `--json`.
With `--wait` it prints `run <id>` on stderr in place of either, and then waits as `sous wait`
does. A run past its project's cap waits for a slot (see [Caps and the queue](#caps-and-the-queue)),
and the command adds "Run X waits for a slot, with no run ahead of it." on stderr, or "1 run" or "N
runs". Without `--wait`, `--json` prints `{"id": ..., "queued": {"ahead": N}}` and no line. With
`--wait`, the line goes to stderr with or without `--json`. `sous wait` keeps waiting while the run
is queued, and its timeout line is then "Run X still waits for a slot. The timeout passed.". A
run's title is the workflow's name, a colon and the first line of its first input that has a value,
or the workflow's name alone. A prompt run's title is the prompt's first line.

The refusals:

- "run takes a workflow or a prompt: run <workflow> [--<input> <value>] or run \"<prompt>\"."
- "Unknown option --x. Inputs go with a workflow, and no workflow is named <word>."
- "--agent goes with a prompt."
- "A workflow takes its inputs as --name value, not as more words: <words>"
- "--place takes worktree or folder."
- "--timeout goes with --wait." and "--timeout takes a number of seconds."
- "The --env-file X does not exist."
- every problem `sous check` would name in the workflow, its files and its agents, one per line

### sous status

With no run, it lists every run of the home. Those that need you come first, then those that run,
then the rest. A run that waits for a slot is among the rest, with the status `queued`. A line is
the id, the status, the title and the entries at work. A run a trigger started has the title
`<trigger>: <the delivery's title>`, or the trigger's name. A run that needs you
adds a line per wait, and a hint under it:

```text
implement.2 asks: Which cache library, lru-cache or our own?
  sous tell 20261210-101500-3f9a implement.2 "<answer>"
approve-plan.1 needs approval: Read the plan. Exits: approve, revise.
  sous approve 20261210-101500-3f9a approve-plan.1 [--exit approve|revise] [--note "<text>"]
```

A step that waits for a usage limit adds "<entry> waits for the usage limit until <time>". With no
runs it prints "No runs yet. Start one with sous run."

With a run, it shows the run's id, status and title, its folder and branch, each step with its
entries, what waits, the result or the reason, and the last 5 events. `--tree` also shows the
frames of workflow steps, parallel branches and helpers, and a helper's line gives the reason its
starter gave. `--tree` needs a run: "--tree goes with a run id."

### sous log

Prints each event of the run as its number, its time and a line, with any longer text indented
under it. `--entry <path>` prints the transcript of that entry instead: `[user]`, `[assistant]`,
`[tool call X]`, `[tool result X]`, `[tool error X]` and `[error]` lines, with ` in subagent S` on
the lines of a subagent. `-f` keeps printing while the run runs.

### sous wait

Waits until the run ends, something in it waits for you, or the timeout passes, then exits with a
code of the table above. It prints the result when the run is done, the waits when it waits, and
otherwise a line on stderr:

- "Run X still runs. The timeout passed."
- "Run X was interrupted: its worker ended without writing how the run ended. sous resume X goes
  on from where it was."
- "Run X <status>: <reason>"

`--json` prints `{ id, status, result, reason, waits, artifacts, scripts }`, with the result or the
reason, what waits, every artifact of the run, and the outcome of each script (see
[The result](#the-result)).

### sous tell

`sous tell <run> [<entry>] "<text>"` sends a message to an entry that is at work or asked a
question. See [Steering, stop and resume](#steering-stop-and-resume). It replies "Sent to
<entry>.", and adds " Run X is <status>, so the message waits for sous resume X." when the run is
stopped, blocked, failed or interrupted.

The refusals:

- "The message is empty."
- "Run X is done, so no step reads a message to it."
- "Name the entry. These are at work or asking: a, b."
- "<entry> is not at work or asking, so it reads no message." with what the run is doing
- "No step of run X is at work or asking, so no step reads a message." with what the run is doing

An agent of the run that types `sous tell` in its shell answers as itself, and the step that
asked reads "<entry> answered:" in place of "The person answered:".

### sous approve

Picks an exit of the approval that waits. `--exit` names it, and the first exit is the default.
`--note` sends a note to the step the exit goes to. It replies "Chose the exit E at <entry>.",
with the same addition as `sous tell` when the run does not run. An approval to start a helper is
named by the helper's path, such as `implement.1/~scout`, and its exits are `approve` and
`refuse`.

The refusals:

- "Name the entry. These approvals wait: a, b."
- "The approval X has no exit named E. Its exits: a, b."
- "Run X is done, so there is nothing to approve."
- "No approval of run X waits, so there is nothing to approve." with what the run is doing

### sous artifacts

With a run, lists each artifact as its entry, its file and its size in bytes, or "Run X saved no
files yet.". With an entry and a file, prints the file's bytes as they are:
`sous artifacts <run> plan.1 plan.md`.

### sous join

Opens an entry's session in your terminal, in the program it runs on, in the entry's folder. The
worker cuts the step's turn and waits. When you leave, the step goes on with "Continue the task.".
The command prints "Opening the session of <entry>. When you leave it, <entry> goes on with
\"Continue the task.\"" first. With no entry it takes the one entry that has a session. `~overseer`
joins the overseer's session.

The refusals:

- "Run X has a session in a, b. Name the entry to join."
- "<entry> has no session yet, so there is nothing to join."
- "<entry> is no entry of an agent step, so it has no session to join."
- "Run X is done, so its steps take no more turns."
- "Process P holds the session of <entry> already."

### sous stop, resume and discard

`sous stop <run>` stops the worker and every turn and script of the run, then prints "Run X is
<status>.". The sessions and the folder stay.

`sous stop` on a queued run takes it out of the queue, and its status event says "Stopped while it
waited for a slot.".

`sous resume <run>` starts a worker again for a stopped, failed, interrupted or blocked run, and
prints "Run X goes on.". The run asks for a slot first, at the back of the queue, and is `queued`
while its project is full. See [Steering, stop and resume](#steering-stop-and-resume) for where it goes
on. `--set` takes `model` and `effort` only: "--set harness=<value>: a session cannot move to
another program, so sous resume takes model and effort only.". It refuses "Run X is done, so there
is nothing to resume.", "Run X runs already." and "Run X waits in the queue for a slot already.".

`sous discard <run>` deletes a run that does not run. It runs the project's `teardown` in each
worktree of the run, then removes the output folders, the worktrees, their branches and the run's
folder. It prints "Run X is gone, with its worktree and its branch sous/X.", and a line for each
thing that went wrong, such as a teardown that failed. A queued run leaves the queue. A running run is refused: "Run X runs. Stop
the run first with sous stop X."

### sous check

`sous check <name or path>` checks a workflow or an agent file. A word with a slash, or one that
ends in `.yaml`, `.yml`, `.md` or `.toml`, is a path. A name is a workflow first, then an agent. It
prints each problem, then each warning as `warning: ...`, or "No problems.". It exits 1 when there
is a problem. [What sous check says](#what-sous-check-says) lists them.

### sous catalog

Lists what a run in this project can use:

- `Programs:` each as `name  ready, version V, models ..., efforts ...` or `name  not ready: <problem>`
- `Workflows:` each with its description and inputs, as `--x <value>` or `[--x <value>]` when optional
- `Agents:` each with its description
- `Skills:` and `MCP servers:` when there are some

### sous init

Writes a working example into the project, and never overwrites a file:

| File | What it is |
| --- | --- |
| `.sous/workflows/ticket.yaml` | plan, an approval of the plan, implement with the tests as a handoff script, a parallel review, a decision that loops back, and wrap-up |
| `.sous/workflows/wrap-up.yaml` | the last tests, then a summary. `ticket` runs it as a workflow step. |
| `.sous/agents/planner.md`, `implementer.md`, `reviewer.md` | the agents of the steps |
| `.sous/scripts/tests.sh` | runs `npm test` when `package.json` has a test script, else `git diff --check` |

It prints "sous init wrote these files:" and the list, or "sous init wrote no file, since each was
there already.", then the next two commands: `sous check ticket` and
`sous run ticket --ticket "<text>"`.

### sous doctor

Prints one line per check as `name: text`, and exits 1 when a check fails:

| Check | A failure says |
| --- | --- |
| git | "git is not installed. Install git, which sous needs for worktrees." |
| Node.js | "Node.js X is too old. sous needs Node.js 22 or newer." |
| Claude Code, Codex | "<name> listed no models. Run <program> once by hand and see what it says." or "Nobody is logged in to <name>. Run <program> and log in." |
| Home | "sous cannot write in X: ..." |
| Server | that a server of sous 0.2.0 runs for this home |
| Skill | "The sous skill is not installed for <name>." or "The sous skill of <name> is from sous V, and this is W." with " Run sous skill install." |

A missing program shows as skipped when the other one is ready. sous checks logins with
`claude auth status` and `codex login status`. When it cannot tell, the line is "ok, but sous
cannot tell whether someone is logged in to <name>."

When `~/.sous/secrets.env` exists, a `Secrets` line follows. It is "ok", or "ok, but others than
you can read F. Run chmod 600 F." when the file's mode lets others read or write it. It never
fails.

Each trigger that is on adds its own lines. `trigger <name> connector`, and `trigger <name> report
connector` when its report goes to another connector, fails when the connector is not installed or
does not answer `describe` within 10 seconds. `trigger <name> secrets` fails when a secret the
trigger's file names, for its connector, its report or its webhook, is missing or empty in
`~/.sous/secrets.env`. It names the secret and the file, never a value. A trigger whose file has a
problem gets one line, `trigger <name>`, with the problem.

### sous trigger

`sous trigger` works on the triggers of the project's `.sous/triggers.yaml` (see
[Triggers](#triggers)), through the server's triggers part. `--project <path>` names the project
folder, else it is the folder sous runs in. The server refuses a trigger file with a problem, a
name the file lacks and a failed install with a 400, so the command exits 2.

`sous trigger list` prints one line per trigger: its name, `on` or `off`, its source with the cron
line of a clock, and `workflow <name>`. Indented lines follow when they apply:

```text
issue-comments  on  connector  workflow answer-comment
  address: http://127.0.0.1:4318/hooks/3f9a0c12/issue-comments
  last: 2026-12-13T14:02:11.000Z  started  run 20261213-140211-7c1e
nightly-deps  on  clock 0 3 * * *  workflow update-deps
  next: 2026-12-14T08:00:00.000Z
```

`address:` is the address a webhook trigger, or a connector trigger with no `poll`, takes webhooks
at. `next:` is the next minute of a clock that is on. `problem:` gives the file's problems, and
`last:` the time, the outcome and the run of the trigger's last log line. With no file, or a file
that names no trigger, it prints "<project>/.sous/triggers.yaml names no trigger.".

`sous trigger on <name>...` turns the triggers on for this machine, and prints "<name> is on." for
each. `--all` turns on every trigger of the file. It first installs each npm connector the triggers
run that is not installed (see [Where a connector comes from](#where-a-connector-comes-from)). A
failed install turns no trigger on. A trigger that is on already keeps the time it was turned on.

`sous trigger off <name>...` turns the triggers off, and prints "<name> is off." for each one that
was on, or "No trigger was on.". `--all` turns off every trigger of the project that is on. It
also turns off a trigger the file no longer names, and the triggers of a project folder that is
gone.

`sous trigger test <name>` shows what a delivery would do. It starts nothing and writes nothing. It
skips the duplicate check, as a fire does, and asks the server whether the item is busy:

```text
issues-labeled  started: a fire would ask for a run. A test starts nothing.
delivery: 44191023
workflow: implement-ticket
inputs:
  ticket: github:acme/app#12
from: origin at its default branch
title: issues-labeled: Fix the login page
```

When a check stops the delivery, the first line is `<name>  <outcome>: <why>`, with the outcome
`bot`, `filtered` or `busy`. `empty:` lists each path a template named that the delivery lacks.

`sous trigger fire <name>` takes the delivery through every check now, under the id
`<id>~fire-<milliseconds>`, so the duplicate check passes. It works on a trigger that is off. The
part does not save the delivery, and follows the run's reports as for any other. It prints
`<name>  <outcome>`, then `  run <id>` when it made a run, then `: <why>` when there is one. It
exits 1 when the outcome is `failed`.

Test and fire take the delivery `--delivery <id>` names among the trigger's saved deliveries, or
the JSON object of `--file <path>`, sent whole. With neither, a clock trigger takes a tick of the
minute now, and any other trigger its latest saved delivery.

`sous trigger log [<name>]` prints the project's delivery log, or one trigger's, newest last. It
prints the last 50 lines, or the last `--limit N` up to 500. A line is the time, the trigger, the delivery, the
outcome, and `run <id>` with the run's status now, `gone` when the server no longer has the run.
The reason follows on an indented line. With no lines it prints "No deliveries yet.".

The refusals:

- "trigger takes list, on, off, test, fire or log."
- "trigger list takes no arguments."
- "trigger on takes a trigger's name or --all." and the same for off
- "trigger test takes one trigger's name." and the same for fire
- "trigger X takes --delivery or --file, not both."
- "<path> is over 1 MB, the most a delivery may be.", "<path> is not a JSON delivery: ...", and
  "<path> is too large: with the project and the trigger's name, the call would be over 1 MB, the
  most the server takes."
- "trigger log takes at most one trigger's name." and "--limit takes a whole number of at least 1."
- the server's sentences, such as "<project>/.sous/triggers.yaml has no trigger a, b.", "<name>
  has no saved delivery X." and "<name> has no saved delivery yet. Give one whole."

### sous connector check

`sous connector check <path>` runs the conformance kit on a connector folder and the cases in its
`recordings/` folder, through the server's triggers part (see
[Checking a connector](#checking-a-connector)). A relative path starts from the folder sous runs
in. It prints each check with its number, status and rule, each case with its status, then each
failure:

```text
check 1  passed  describe answers, and lists every verb the recordings use and every secret a case gives.
check 5  failed  A poll from the cursor of an earlier case gives no delivery id that case gave.
case 01-poll-first.json  passed
case 02-poll-next.json  failed
failure: 02-poll-next.json, check 5: ...
```

A check is `skipped` when the connector lists none of the verbs it is about. It exits 0 when every
check and case passes, else 1. It waits up to 60 minutes for the kit, since each call of the
connector may take 60 seconds. The refusals are "connector takes check." and
"connector check takes one connector folder.".

### sous serve

Runs the server in the terminal and opens the page in the browser, unless `--no-open`. It prints
"Serving the page at <url>" and "Ctrl-C stops it.". When a server of the same version already runs
for the home, it prints "The sous server already runs at <url>. sous serve --stop stops it." and
opens the page. A server of another version is stopped and replaced. `--port` takes a number from
0 to 65535, and 0 takes a free port.

`sous serve --stop` sends the server SIGTERM, waits up to 10 seconds, and prints "The sous server
at <url> is stopped. Its runs go on.". With no server: "No sous server runs for the home <home>."

### sous mcp

An MCP server on stdin and stdout, for an agent outside sous. Claude Code adds it with:

```sh
claude mcp add sous -- sous mcp
```

It answers `initialize`, `ping`, `tools/list` and `tools/call`, in the protocol versions
2025-11-25, 2025-06-18 and 2025-03-26. It starts the server at its first tool call.
[The MCP tools](#the-mcp-tools) lists the tools.

### sous skill

`sous skill install` copies the sous skill, which teaches an agent to drive sous, into
`~/.claude/skills/sous` (or `$CLAUDE_CONFIG_DIR/skills/sous`) for Claude Code and into
`~/.agents/skills/sous` for Codex. Each copy has a `.sous.json` with the version of sous it came
from. It prints "The sous skill of sous V is installed:", the folders, and "A session that starts
from now on loads it.". It refuses a folder it did not write: "<folder> holds something sous did
not put there. Move it aside, then run sous skill install again." A link there, or a chain of
links, that ends at a `cli/skill/sous` folder is one a person made to a sous package's skill. Install
puts a copy in its place and removes only the first link, never the rest of the chain or the folder.

`sous skill uninstall` removes the copies sous wrote and those links, and leaves any other folder.
`sous skill status` names each folder and the version of its copy, or for a link the folder its
chain ends at, and says when the copy is from another sous: "Run sous skill install to update it."

## The home and the server

### The home folder

The home is `SOUS_HOME`, else `~/.sous`:

| Path | What it holds |
| --- | --- |
| `config.json` | your settings (see [~/.sous/config.json](#sousconfigjson)) |
| `workflows/`, `agents/` | your own workflows and agents, for every project |
| `runs/<run>/` | each run's files (see [The run folder](#the-run-folder)) |
| `worktrees/` | the worktrees of runs, parallel branches and helpers |
| `server.json` | how to reach the server |
| `server.log` | what the server printed when a command started it |
| `secrets.env` | your named secrets (see [Named secrets](#named-secrets)) |
| `recovery.json` | the runs recovery saw, and how often it resumed each |
| `queue.json` | the runs that wait for a slot, in order, with their groups and caps |
| `triggers/on.json` | the triggers that are on, each with its project and the time it was turned on |
| `triggers/log.jsonl` | the delivery log, one JSON line per delivery or error |
| `triggers/state/<key>.json` | a trigger's seen delivery ids, its last clock minute, its poll cursor, its failures in a row and its problem |
| `triggers/saved/<key>.jsonl` | a trigger's last 50 deliveries, for test and fire |
| `triggers/items.json` | each work item's runs, for the busy check |
| `triggers/reports.json` | the runs the part follows, with the reports still to send |
| `connectors/<package>@<version>/` | each npm connector `sous trigger on` installed, with `/` in the name as `+` |

The triggers part of the server writes every file under `triggers/`, and `sous trigger on` writes
`on.json` and the `connectors/` folders through it. `<key>` is the first 8 hex digits of the sha256
of the project's real path, a dash and the trigger's name. The part writes each file whole and
renames it into place, except the log, which only grows. It only reads `secrets.env`.

### The server

One server per home runs the runs. It answers the API, serves the page, starts each run's worker,
sends the notifications and resumes a run whose worker died. Each run has one worker process,
started detached, so a crash of one run leaves the others. Stopping the server stops no run.

A command that calls the server reads `~/.sous/server.json` and calls `GET /api/v1/health` with its
token. When no server answers, it starts one in the background with `sous serve --no-open`, with
its output in `~/.sous/server.log`. A server of another version is stopped and replaced. A server
of sous 0.2.0 that still runs for the home makes the new one refuse to start.

The server listens on 127.0.0.1, at `--port`, else the `port` of `~/.sous/config.json`, else 4318.
It never moves to another port by itself. A taken port stops it with "Port N is taken. Set `port`
in <home>/config.json or pass --port.". It writes `server.json`, readable by you alone, and removes
it when it stops cleanly:

```json
{ "pid": 4242, "url": "http://127.0.0.1:4318", "token": "...", "version": "0.4.0", "startedAt": "2026-12-10T15:00:00.000Z" }
```

### Who may call it

| Check | The answer when it fails |
| --- | --- |
| The `Host` is `127.0.0.1:<port>` or `localhost:<port>`. | 403 "This server answers only at 127.0.0.1 or localhost." |
| An `Origin`, when there is one, is the server's own. | 403 "Only the page itself may call this server." |
| A call under `/api/` carries `authorization: Bearer <token>`, the token of `server.json`. | 401 "This call needs the token of server.json, as authorization: Bearer <token>." |
| A body is JSON. | 415 "A call with a body sends JSON." |
| A body is a JSON object of at most 1 MB. | 400 "The body is not a JSON object of at most 1 MB." |

The token is 32 random bytes, new at each start. The page gets it in a
`<meta name="sous-token">` tag of the page the server sends.

A request under `/hooks/` skips every check above, so a service can send a webhook to it. It may
use any method and needs no token. The server reads its body as raw bytes, up to 1 MB, and gives
it to the server's parts, as [Parts of the server](#parts-of-the-server) says. A longer body is
read and dropped, and the parts get the request with `tooLarge` and no body.

| Hook | The answer |
| --- | --- |
| The body is longer than 1 MB. | what the part that takes it answers, such as the triggers part's 413 `{"outcome":"refused"}` |
| No part takes the hook. | 404 "No part takes this hook." |
| The part that takes it fails. | 500 "The server could not take this hook.", and the error goes to the server's output |

## The workflow file

A workflow is a YAML file in the project's `.sous/workflows`, in `~/.sous/workflows`, or at any
path. sous looks for `<name>.yaml`, then `<name>.yml`, in the project first.
`packages/engine/schema/workflow.schema.json` is its JSON Schema, which an editor can use.

```yaml
name: fix
description: Fix a bug, with a review that can send it back.
inputs:
  bug: { type: string, required: true, description: The bug, as you saw it. }
context: { file: context.md }
defaults:
  model: sonnet
steps:
  - id: fix
    agent: implementer
    prompt: "Fix this bug: {{bug}}"
    outputs:
      summary.md: What changed, and how you tested it.
    handoff: [.sous/scripts/tests.sh]
    max_entries: 3
  - id: review
    agent: reviewer
    inputs: [fix/summary.md]
    prompt: Review the change in this folder.
    to:
      - { step: fix, when: The change needs more work. }
      - { step: done, when: The change is ready. }
```

### Top-level keys

| Key | What it is |
| --- | --- |
| `name` | The workflow's name. Default: the file's name without its ending. Letters, digits, dashes and underscores. |
| `description` | One line for the catalog and the page. |
| `inputs` | The run's inputs, by name. See [Inputs and placeholders](#inputs-and-placeholders). |
| `context` | Text every agent step of this workflow gets once per session, before its first task. Text, or `{ file: <path> }`. |
| `defaults` | The workflow's layer of settings for its agent steps: `agent`, `harness`, `model`, `effort`, `skills`, `mcp_servers`, `tools`, `helpers` and `secrets`. Its `secrets` reach its script steps too. See [Settings in layers](#settings-in-layers). |
| `place` | `worktree` or `folder`. See [Place, setup and teardown](#place-setup-and-teardown). `--place` wins. |
| `copy` | Files git ignores to copy into a new worktree, as paths from the project folder. |
| `steps` | The steps, in order. At least one. |
| `results` | Named results: a map from a name to `<step>/<file>`, a file a step saves. See [Named results](#named-results). |

### Inputs and placeholders

An input has `type` (`string`, `number` or `boolean`), `required`, `default` and `description`.
`sous run <workflow> --<input> <value>` gives one. An input may not be named `from`, `place` or
`set`, which are flags of `sous run`.

`{{name}}` in a `context`, a `prompt`, an `approval`, a `run` line, an `args` item or a `with` value
is replaced by the input's value, or by nothing when it has none. In a `run` line the value goes
into the command as written. A script reads it safely as `$SOUS_INPUT_<NAME>`.

| Problem | What sous says |
| --- | --- |
| an unknown name | "`prompt` of step a uses {{x}}, which is not an input. The inputs are ..." or "... The workflow has no inputs." |
| the form `{{ inputs.x }}` | "`prompt` of step a uses {{ inputs.x }}. Write {{x}}." |
| a missing required input | "The input X is required. Give it as --X <value>." |
| a wrong type | "The input X must be a number, and it got V." (or true or false) |
| an input the workflow lacks | "<workflow> has no input X. Its inputs: ..." |
| the name `from`, `place` or `set` | "The input X has the name of a sous run flag, so --X cannot give it. Rename it." |

### Text from a file

A `context`, a `prompt` or an `approval` can be `{ file: <path> }`, a Markdown file whose path is
relative to the workflow file. sous reads it when the run starts and fills its placeholders. A
missing file: "`prompt` of step a names the file X, which is not there."

### Steps and exits

A step has an `id`, unique in the file, made of letters, digits, dashes and underscores. `done` is
reserved, since it ends the workflow. Exactly one key says the step's kind:

| Kind | Its key | It leaves by |
| --- | --- | --- |
| agent | `prompt` | the exit the agent names in its handoff |
| approval | `approval` | the exit the person picks |
| script | `script` or `run` | `to` on exit code 0, `on_fail` on any other |
| workflow | `workflow` | `to`, once the nested workflow ends |
| parallel | `parallel` | `to`, once every branch ended |

`to` is a step id or `done` for one exit, or a list of `{ step, when, name }` for several. Left
out, the exit goes to the next step in the list, or to `done` for the last step. `when` tells
whoever picks when to take the exit. `name` is how the exit is picked, and defaults to the target's
id, so two exits to the same target need names. A script step, a workflow step and a parallel step
have one exit.

Every kind takes `inputs`, a list of artifacts as `<step>/<file>` (see
[Passing an artifact](#passing-an-artifact)), and `max_entries` (see [Loops and the cap](#loops-and-the-cap)).

### Agent steps

| Key | What it is |
| --- | --- |
| `prompt` | The task, sent as typed after the inputs are filled in. Text, or `{ file: <path> }`. A prompt that starts with a slash command or a skill works as in a session you open by hand. |
| `agent` | The agent file, by name. Left out, the layers' `agent` applies, and with none the step runs as a plain session. |
| `harness` | `claude` or `codex`, the program of the session. |
| `model`, `effort` | The session's model and reasoning effort. |
| `skills` | Skills the session may use, added to the agent's. |
| `mcp_servers` | MCP servers by name, added to the agent's. `false` drops one a lower layer gave. A server is `{ command, args, env }` or `{ url, headers }`. |
| `tools` | `{ allow: [...], deny: [...] }`, added to the agent's lists, such as `Bash(git *)` or `mcp__linear__create_issue`. |
| `helpers` | `off`, `on` or `ask`, or `{ mode, max, depth }`. See [Helpers](#helpers). |
| `secrets` | Names of secrets in `~/.sous/secrets.env` the session gets as variables, added to the agent's. See [Named secrets](#named-secrets). |
| `fresh` | `true` starts a new session at each entry. Default `false`: the step goes on in its session. |
| `session` | A name. Steps with the same name take turns in one session, and must resolve to the same agent and harness. |
| `outputs` | The files the step must save, by file name. A value is a description, nothing, or `{ description, schema }` for a JSON file. |
| `handoff` | Scripts that run when the agent hands off, in order. Each is a script's path, `{ script, args }` or `{ run: <command> }`. |

`${NAME}` in an MCP server's `env` or `headers` is read when a turn starts from your environment,
then the run's `--env-file`, then the step's named secrets, so the last one that has the name
wins and a secret never lands in the run's files.

A session belongs to its step. A step the run comes back to goes on in its session and gets only
the new message. A usage limit makes the step wait for the reset and go on in the same session.

### Approval steps

`approval` is what the person reads, as text or `{ file: <path> }`. The step stops the run, also a
hands-off run and a run with an overseer, until someone picks an exit with `sous approve`, the
page, the API or the MCP tool. A single exit is named `approve` unless it says otherwise. `inputs`
lists the artifacts shown with it.

### Script steps

`script` is the path of a script file in the project, from the project folder, with `args` as a
list. `run` is a command line for bash in its place. `on_fail` names where the run goes when the
command exits with another code than 0. Left out, a failure blocks the run, and `sous resume` runs
the script again. `outputs` lists files the command must save in `$SOUS_OUT`, with a JSON file
checked against its schema. `secrets` lists names of secrets in `~/.sous/secrets.env` the command
gets as variables, added to those of the workflow's, the project's and your defaults. A script step
takes no other setting, and no agent file's secrets. A command that exits 0 without them counts as failed. The run takes
`on_fail`, or blocks with "The script step S exited with code 0. <problems> It has no on_fail, so
sous resume runs it again."

### Scripts and their variables

When the run starts, sous copies each script file the run names into the run's folder, from the
commit the run starts from. When that commit lacks the file, or the project has no commit, the copy
comes from the project folder, and `sous check` warns about it. sous always runs its copy, so an
agent that edits a script changes nothing about what runs. A `run` line lives in the run's plan,
and nothing in the repository holds it.

A file that starts with `#!` runs by itself, and any other with bash. Each script runs in the
step's folder, in a process group of its own, so a stop ends what it started. sous keeps the last
200,000 characters of its output.

Every script and `run` line gets:

| Variable | What it holds |
| --- | --- |
| stdin | the handoff message, for a handoff script. For a script step, the message the step received. |
| `SOUS_RUN_ID` | the run's id |
| `SOUS_ENTRY` | the entry's path, such as `wrap-up.1/last-tests.1` |
| `SOUS_OUT` | the entry's output folder |
| `SOUS_FILES` | for a script step, the files to read, one line each: a name, a tab and an absolute path |
| `SOUS_ATTACHED` | the folder of the files attached to the run's start, when it has any |
| `SOUS_INPUT_<NAME>` | each run input, its name in capitals with other characters as `_` |
| the rest | your environment, then `.sous/secrets.env`, then the `--env-file` |
| named secrets | for a script step, each secret its `secrets` and the defaults list, after all of the above |

A handoff script runs when the agent calls `handoff`, after the outputs check. The first one that
exits with another code than 0 refuses the handoff, and the agent reads its output in the same
turn.

### Loops and the cap

A loop is an exit to an earlier step. `max_entries: 3` caps the entries of that step in its frame.
When an exit would make entry 4, the run is blocked with the reason "The step implement was entered
3 times, its cap." The worktree, the sessions and the files stay. `sous resume` allows one more
entry and goes on. sous sets no other limit, on turns, time or spend.

### Workflow steps

`workflow` names another workflow, by name as `sous run` finds it, or by a path that ends in
`.yaml` or `.yml`, relative to this file. `with` gives values for its inputs, and they take
placeholders. Its first step receives what the workflow step received, and the `inputs` of the
workflow step. It works in the same folder, with sessions of its own. When it ends, the workflow
step's message is its last step's message and its artifacts are that entry's. Each entry of the
workflow step runs the nested workflow afresh. A question, an approval or a block inside it is the
run's, named by its path, such as `wrap-up.1/summary.1`.

| Problem | What sous says |
| --- | --- |
| no such workflow | "... runs the workflow X, which is not in .sous/workflows or <home>/workflows." or "..., which is not there." |
| a workflow of sous 0.2.0 | "..., which is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps." |
| a cycle | "..., and a workflow cannot contain itself: a.yaml runs b.yaml runs a.yaml." |
| an unknown input | "`with` of step x gives X, which is no input of W. Its inputs: ..." |
| a missing input | "`with` of step x leaves out the input X, which W requires." |
| a wrong type | "`with` of step x gives X the value V, and the input X of W must be T." |

A problem inside the nested workflow starts with its file's path.

### Parallel steps

`parallel` lists branches that run at once. A branch has an `id`, unique in its step, and the keys
of one agent step, one script step or one workflow step, without `to`, `on_fail` and
`max_entries`. A branch with more than one step is a workflow. A branch's `inputs` name steps
around the parallel step.

Each branch works in a worktree of its own, made from the last commit of the step's folder, at
`~/.sous/worktrees/<run>-<entry>-<branch>` on the branch `sous/<run>-<entry>-<branch>`, such as
`<run>-review-1-correctness`. Characters other than letters, digits, dashes and underscores become
dashes, and a taken name gets `-2`, `-3`. Changes the folder has not committed are not in the
branches, and the run's events say so: "The folder F has changes that are not committed. The
branches of E start from its last commit, without them." The project's `setup` runs in each.

The step waits for every branch. A branch that asks, waits for an approval or is blocked holds the
step while the others go on. Then the step's message lists each branch: "The branch B worked on the
git branch G in F. It said:" and its last message. Its artifacts are each branch's, as
`<branch>/<file>`. sous merges nothing. The next step reads the message and merges what it wants
with git.

A parallel step needs a git repository with a commit, also for a run with `place: folder`. A run
without one does not start: "A parallel step gives each branch a worktree, which needs a git
repository with a commit."

### Helpers

`helpers` on an agent step, or in a layer's defaults, says whether its agent may start helpers
with the tool `start`:

| Value | Meaning |
| --- | --- |
| `on` | The agent may start helpers. The default. |
| `off` | `start` is refused: "This step does not allow helpers. Do the side task yourself." |
| `ask` | Each start waits for the person's approval, with the exits `approve` and `refuse`. |
| `{ mode, max, depth }` | `mode` is one of the three. `max` caps the helpers one entry may start, 8 by default. `depth` caps how deep helpers of helpers go below the step, 2 by default. |

A helper is a saved workflow, an agent, a workflow file, or a plain session the agent names. It
works in its starter's folder, or with `place: worktree` in a worktree of its own,
`~/.sous/worktrees/<run>-<entry>-<name>`, made from the starter's last commit, where the project's
`setup` runs first. Its entries are under the starter's entry, such as `implement.1/~scout/main.1`.
A second helper with a taken name gets the name and a number.

### What sous check says

`sous check` reads the workflow with its nested workflows, prompt files and agent files, as a run
does, and names each problem in one sentence:

- a key the schema does not take, or a value of the wrong form
- "Step a has prompt and run. A step has exactly one of prompt, approval, script or run, workflow
  and parallel."
- "Two steps have the id X. Give each step an id of its own."
- "Step X has two exits named N. Give each exit its own `name`."
- "`to` of step a names X, which is no step. The steps are ..., and done ends the workflow."
  The same for `on_fail`.
- "`inputs` of step a names x/y.md, and the workflow has no step x."
- "`inputs` of step a names x/y.md, and step x declares no output y.md. It declares ..."
- "No exit reaches step X, so it never runs."
- "No path from the first step reaches done, so the workflow never ends."
- "Step X is a script step, which has one way out, so its `to` names one step. A script's failure
  takes on_fail."
- "`args` of step X goes with `script`, and the step has `run`. Write the arguments in its command
  line."
- "... has the id done, which ends the workflow. Give it another id."
- a script outside the project: "Step X names the script S, which is outside the project. Name a
  script by its path from the project folder." or "..., which is not there."
- an agent with no file: "The agent X of step a has no file. sous looks for it in .sous/agents,
  <home>/agents, and the agents folders of Claude Code and Codex."
- "Step X sets the harness H, and its agent file F names G. A step runs its agent file on the
  program the file names."
- "The session S is shared by steps a and b, which resolve to ... Steps that share a session need
  the same agent and harness."
- "Step X: Claude Code has no model M, from <layer>. It lists: ..." and the same for an effort
- an output schema that uses a keyword or a form sous does not check (see
  [JSON outputs](#json-outputs))
- "steps.a.secrets in F must be a list of variable names, each of letters, digits and underscores
  and not starting with a digit." The same for `defaults.secrets` and an agent file's `secrets`.
- "steps.a.secrets in F names SOUS_TOKEN. A secret's name may not start with SOUS_, which sous
  keeps for its own variables."
- "`results` names x/y.txt for N, and the workflow has no step x." or "..., and step x declares no
  output y.txt. It declares ..."
- "The result N needs a name of letters, digits, dashes and underscores.", "`results` gives N the
  value V, which is not a reference such as open-pr/pr-url.txt." and "`results` must be a map from
  a name to a reference such as open-pr/pr-url.txt."
- the problems of placeholders, inputs, nested workflows and branches above

The warnings do not stop a run:

- "Step X is a parallel step, and the project is no git repository with a commit. A parallel step
  gives each branch a worktree, which needs a git repository with a commit."
- "The project is no git repository with a commit, so sous copies the script X from the project
  folder." or "The last commit lacks the script X, so sous copies it from the project folder."
- "<subject> runs on Codex with skills, and Codex takes no list of skills for a session, so they do
  not reach it."
- "<subject> runs on Codex and lists built-in tools in `tools`: X. Codex has no switch for them."
- "Step X: the secret N, from <layer>, is not in <home>/secrets.env." A run's start refuses the
  same sentence with a 400, and makes no run.
- "sous cannot read F: permission denied. Run chmod 600 F." when the secrets file cannot be read.
  A run's start refuses it with a 400 too.

### A workflow of sous 0.2.0

sous 0.2.0 wrote workflows as Markdown files. This sous refuses one, in `sous run`, `sous check`
and a workflow step: "This is a workflow of sous 0.2.0. sous now reads YAML workflows made of
steps. `sous init` writes an example."

## Agents and settings

### The agent file

An agent is a role, with its instructions and settings, kept in a file that steps name. A sous
agent file is Markdown with a YAML frontmatter, and the body is the role's instructions:

```markdown
---
description: Reviews a change for correctness.
model: opus
effort: high
tools: { deny: [Edit, Write] }
---
You review the change in this folder. ...
```

| Key | What it is |
| --- | --- |
| `description` | One line for the catalog and the page. |
| `harness` | `claude` or `codex`. The file then runs on that program, whatever a layer says. |
| `model`, `effort` | The session's model and reasoning effort. |
| `skills` | Skills the session may use. |
| `mcp_servers` | MCP servers by name, as on a step. |
| `tools` | `{ allow, deny }` |
| `secrets` | Names of secrets in `~/.sous/secrets.env` the session gets. See [Named secrets](#named-secrets). |
| `avatar` | `{ shape, color }`: a shape of `circle`, `square`, `hex`, `blob` or `drop`, and a color of `sage`, `lavender`, `teal`, `rose`, `olive`, `sand`, `slate` or `stone`. A key left out is picked from the name. |

A key the file does not take is a problem: "The agent file F has an unknown key `k`. It takes
description, harness, model, effort, skills, mcp_servers, tools, secrets, avatar."

sous also reads the agents of Claude Code and Codex as they are. From a Claude Code file it takes
`description`, the body, `model` (not `inherit`), `effort`, `skills`, inline `mcpServers`, `tools`
as the allow list and `disallowedTools` as the deny list, and it runs on Claude Code. From a Codex
TOML file it takes `description`, `developer_instructions`, `model` and `model_reasoning_effort`,
and it runs on Codex.

### Where a name resolves

sous looks for an agent named `x` in this order, and takes the first file it finds:

1. the project's `.sous/agents/x.md`
2. `~/.sous/agents/x.md`
3. the project's `.claude/agents/x.md`
4. `$CLAUDE_CONFIG_DIR/agents/x.md`, then `~/.claude/agents/x.md`
5. the project's `.codex/agents/x.toml`
6. `~/.codex/agents/x.toml`

### Settings in layers

An agent step's settings come from five layers, highest first:

1. the step
2. its agent file
3. the workflow's `defaults`
4. the `defaults` of the project's `.sous/config.json`
5. the `defaults` of `~/.sous/config.json`

`model`, `effort`, `harness`, `helpers` and the default `agent` take the first layer that sets
them. `skills`, the two `tools` lists and `secrets` add up across the layers, each name once. An MCP server takes the highest
layer that names it, and `false` drops it. The harness is `claude` when no layer sets one. An agent
file that names a program wins over every layer, and a step that sets another harness is a
problem.

An `effort` of Claude Code is `low`, `medium`, `high`, `xhigh` or `max`, and one of Codex is
`none`, `minimal`, `low`, `medium`, `high` or `xhigh`. sous checks a model against the list the
program gives, and `sous catalog` prints the lists.

### --set

`--set [<step>.]<key>=<value>` on `sous run` sets `model`, `effort` or `harness` above every layer,
for the rest of the run. With a step it reaches that agent step, or every agent branch of that
parallel step. Without one it reaches every agent step of the run's workflow and of its parallel
branches. It never reaches a nested workflow, a helper or the overseer. When two sets name one
setting, the later one wins. `sous resume --set` takes `model` and `effort` for the rest of the
run.

Each refusal starts with `--set <text>: `:

- "write it as [<step>.]<key>=<value>, where the key is model, effort or harness."
- "the run has no step X that a --set can name. The steps a --set can name: ..."
- "K is not a setting. Set model, effort or harness."
- "there is no harness V. The harnesses are claude and codex."
- "the step S runs the agent file F, which names Claude Code. Only a step whose agent file names no
  harness takes a harness."
- "Codex is not ready on this machine: <problem> Ready: ..."
- a model or an effort the program does not have, with its list

### The project's .sous/config.json

| Key | What it is |
| --- | --- |
| `defaults` | The project's layer of settings, with the keys of a workflow's `defaults`. |
| `copy` | Files git ignores to copy into each new worktree, before the workflow's own `copy`. |
| `setup` | The path of a script that runs in each new worktree before any step works there. |
| `teardown` | The path of a script that runs in a worktree before `sous discard` removes it. |
| `concurrency` | How many runs of the project work at once, a whole number of at least 1. |

A script path is from the project folder. A path outside the project or a missing file is a
problem: "... names X, which is outside the project. Name a script by its path from the project
folder." or "... names X, which is not there." A wrong `concurrency` is the problem "`concurrency`
in <file> must be a whole number of at least 1."

### ~/.sous/config.json

| Key | What it is |
| --- | --- |
| `claudePath` | The `claude` program. `CLAUDE_CODE_EXECUTABLE` comes before it, and `PATH` after. |
| `codexPath` | The `codex` program. `CODEX_PATH` comes before it, and `PATH` after. |
| `port` | The server's port, a whole number from 1 to 65535. Default 4318. |
| `notifications` | `false` turns off the desktop notifications. Default `true`. |
| `concurrency` | How many runs of a project work at once, when the project's own config does not say. Default 3. |
| `defaults` | Your layer of settings, the lowest. |

sous leaves keys it does not know alone. A wrong value names the file: "port in <file> must be a
whole number from 1 to 65535."

### .sous/secrets.env and --env-file

Both files hold lines of `NAME=value`. `export` before a name is allowed, quotes around a value are
dropped, and lines that start with `#` are skipped.

- The project's `.sous/secrets.env` reaches every script, `setup` and `teardown`, and never a
  session. sous reads it from the project folder, so a file git ignores works.
- `sous run --env-file <file>` reaches every session and every script of the run. Its path is
  relative to the project. sous reads it again at each turn and each script, so an edit reaches
  the next one. When the file is gone, the turn or script that reads it fails with "The run's
  --env-file X is gone."

The two are not merged with your named secrets, and each keeps working as it does.

### Named secrets

`~/.sous/secrets.env` holds your named secrets, in the same `NAME=value` form. A secret reaches
a step only when a layer lists its name in `secrets`: your defaults in `~/.sous/config.json`, the
project's defaults, an agent file, the workflow's `defaults` or the step. The lists add up, and a
name is a variable name: letters, digits and underscores, not starting with a digit, and not
starting with `SOUS_`, since sous keeps those names for its own variables.

- A session gets each listed secret as a variable of its process, and `${NAME}` in its MCP
  servers' `env` and `headers` can name one. The secret wins over your environment and the
  `--env-file`. The worker keeps a program open between turns only while the turn's variables stay
  the same, so a step that shares a session gets its own secrets, and a changed value reaches the
  next turn.
- A script step gets the secrets of its own `secrets` and of the workflow's, the project's and your
  defaults, never an agent file's, as variables after all its others.
- sous reads the values when each turn or script starts and writes them nowhere: not to `run.json`,
  the events, the transcripts, `worker.log` or the run's view. Names may appear there, values
  never. `sous join` opens a session without them.
- A run's start that lists a secret the file lacks is refused with a 400: "Step X: the secret N,
  from <layer>, is not in <file>." `sous check` gives the same sentence as a warning. A secret
  removed from the file after the start fails the run when the turn or script that needs it
  starts: "The secret N is not in <file>." sous's own variables, such as `SOUS_OUT` and
  `SOUS_ENTRY`, come after the secrets.
- `sous doctor` warns when others than you can read the file. Run `chmod 600 ~/.sous/secrets.env`.

## What an agent sees

### The system lines

sous adds these lines to every session's system prompt, after the agent's instructions:

```text
You work in a sous workflow run. The run moves through steps, and you do the work of one step at a time.
Each step's task comes as a message. Before the task, sous says which step it is, what the step received, the files to read, the files to save and the step's exits.
The MCP server sous gives you these tools:
- mcp__sous__handoff(message, to): leave the step once its work is done and its files are saved. The text of your turn is not passed on. The message is all the next step gets, with the files you saved. Call it once, then end your turn.
- mcp__sous__ask(question): ask the person who started the run, then end your turn. The answer comes as your next message. Ask only what you cannot decide yourself.
- mcp__sous__start(name, prompt) and mcp__sous__tell(helper, message): start a helper for a side task and write to one you started, in a step whose message says you may. A helper's result and its questions come to you as messages. To wait for them, end your turn without a handoff.
Only you call these tools. A subagent of yours never does.
The notes file of the run is <folder>/.sous/notes.md. Write your decisions and assumptions there, in one or two lines each, and read what the others wrote.
```

A hands-off run replaces the `ask` line with "Nobody answers questions in this run. Decide
yourself and write what you assumed in the notes file." Each session also gets `SOUS_RUN_ID` and
`SOUS_ENTRY` in its environment.

### The message of an entry

Each entry of an agent step is one user message, with sous's note first and the step's prompt as
typed after it. The note has these parts, in order, and leaves out a part with nothing to say:

1. Once per session, "The context of this run:", the workflow's `context` and a line of three
   dashes.
2. "You are in the step S of the workflow W. This is entry N of at most CAP." The cap shows only
   when there is one.
3. What the step received, one of:
   - "The step X handed off to this step with this message:" and the message
   - "The person chose the exit E at the approval step X." and, with a note, "Their note:" and the
     note
   - "The script step X exited with code C. Its output:" and the last 4000 characters of the output
   - "The workflow step X ended. Its last step said:" and its message, or "The workflow step X
     ended. Its last step left no message."
   - "The parallel step X ended. Each branch said:" and each branch
   - an answer: "The person answered:", "The overseer answered:", "<entry> answered:" or, in a
     helper, "The step S, which started you, answered:"
4. "Files you can read:" and each artifact with its absolute path and description, or "not saved
   yet".
5. "Before you hand off, save these files in <folder>:" and each output, with its JSON Schema when
   it has one.
6. "You may start helpers in this step, at most N.", with " The person approves each one first."
   under `ask`.
7. The exits: "When the work of this step is done, call the tool handoff with your message. It goes
   to the step X." or "It ends the run, as its result.", or with several exits, "... and one of
   these exits in `to`:" and a line per exit with its `when`.
8. "When you call handoff, sous runs X first. If it fails, you get its output and go on in this
   turn."
9. "The task of this step follows."

A turn that ends with no handoff and no question gets "Continue, or call handoff when this step's
work is done." The third such turn in a row is not sent on. sous asks the person instead: "<entry>
ended three turns in a row without calling handoff. Tell it what to do, or stop the run." A turn
that goes on after a stop, a crash, a usage limit or a join gets "Continue the task."

### The tool handoff

`handoff(message, to)` leaves the step. sous checks a call in this order, and the first failure is
the reply:

| Check | The reply |
| --- | --- |
| a turn of the step runs | "No turn of yours runs now, so there is nothing to hand off." |
| the entry has not handed off | "You handed off already, and a step hands off once. End your turn now." |
| no other call is being checked | "Your other handoff call is still being checked. Wait for its reply." |
| the message has text | "The message is empty. Write what the next step needs in `message`." |
| `to` names an exit, when there are several | "Name the exit in `to`. This step's exits: ..." or "This step has no exit named X. Its exits: ..." |
| each output is saved | "The handoff did not go through. This step must save X in F first. Save it and call handoff again." |
| each JSON output matches its schema | "The handoff did not go through. X does not match its schema: ... Fix the file and call handoff again." |
| each handoff script exits 0 | "The handoff did not go through. The handoff script X failed with exit code C. Its output:" and the output, then "Fix the cause and call handoff again." |

When the agent's own copy of a handoff script differs from the one sous runs, the reply says that
sous runs its own copy, saved when the run started.

An accepted call replies "Handed off. The run goes to the step X. End your turn now: nothing you
write after this reaches anyone." or, for the last step, "Handed off. This was the last step, so
the run ends with your message as its result. End your turn now." A target at its cap still
accepts the call, and the run blocks when it tries to enter it.

### The tool ask

`ask(question)` records the question, and the step waits. The run is `waiting` once nothing else
in it can move. The reply is one of:

- "Asked the person. End your turn now. The answer comes as your next message."
- with `--overseer`: "Asked the overseer, who answers in the person's place. End your turn now. The
  answer comes as your next message."
- in a helper: "Asked the step S, which started you and answers in the person's place. End your
  turn now. The answer comes as your next message."
- in a hands-off run: "Nobody is available. Decide yourself, write what you assumed in the notes,
  and go on." The run's events keep the question.

The refusals are "The question is empty. Write it in `question`.", "You asked already. End your
turn now. The answer comes as your next message.", "You handed off already, so there is nobody to
ask. End your turn now." and "No turn of yours runs now, so there is nobody to ask."

### The tools start and tell

`start` starts a helper and answers at once, while the helper works:

| Input | What it is |
| --- | --- |
| `name` (required) | A saved workflow, an agent, the path of a workflow file that ends in `.yaml` or `.yml`, or a name of the agent's choosing for a plain session. |
| `prompt` | The helper's task. A workflow's first step receives it as its message. |
| `inputs` | A workflow's inputs, such as `{"ticket": "TK-142"}`. |
| `set` | Settings as `<step>.<key>=<value>` or `<key>=<value>`, with the keys `model`, `effort` and `harness`. |
| `place` | `worktree` for a new worktree and branch made from the starter's last commit, `folder` for the starter's folder. Left out, the helper shares the starter's folder. |
| `why` | One line for the person: why this helper, and why this shape. |

The helper's result reaches the starter as a message, "The helper N is done." and its last
message. It goes into the starter's running turn, or comes as the next message when the starter
ended its turn to wait. A helper's question goes to its starter, and the person may answer it
first with `sous tell`.
`tell(helper, message)` writes to a helper the agent started. A starter that hands off stops its
helpers that still work. A refused approval reaches the starter as "The person refused to start
the helper N." A start past `max` or `depth` is refused with the cap and how to raise it.

A call to a tool sous does not have gets "sous has no tool X. Its tools are handoff, ask, start and
tell."

### Questions, hands-off and the overseer

`sous tell <run> "<answer>"` answers a question, and the answer is the agent's next message.
`--hands-off` makes `ask` reply that nobody is available. An approval step still waits.

`--overseer <agent>` sends each question to a session of that agent, found as a step's agent is.
Its settings come from its file and the layers below it, and no `--set` reaches it. Its session is
the entry `~overseer`. Its first message is the run's `context`, then "You are the overseer of this
run of the workflow W. You answer the questions of its steps in the person's place." Each question
comes as "The step S asks this question, in its entry E:", the question, and "When you have the
answer, call the tool handoff with it as your message. It goes to the step that asked." Its handoff
replies "Handed off. Your answer goes to the step S. End your turn now: nothing you write after
this reaches anyone." The overseer never picks an approval's exit.

### Steering, stop and resume

`sous tell <run> [<entry>] "<text>"` reaches an entry at work, at the agent's next tool call. When
the turn makes no more calls, Claude Code runs the message as a turn of its own after the turn's
result. For an entry that asked, the text is the answer. With several entries at work or asking,
the command needs the entry. A path whose last part has no number, such as `implement` or
`wrap-up.1/summary`, means the step's current entry. A tell to a stopped, blocked, failed or
interrupted run waits for its current entry and goes when the run resumes, one message at a time,
so a kept `/compact` still runs as a command.

`sous stop` ends the worker and every turn and script of the run, and the sessions stay. `sous
resume` starts a worker again. A turn that was cut goes on in its session with "Continue the
task.", and a script that was cut runs again. A blocked run takes one more entry of the capped
step, or runs the failed script again.

### Place, setup and teardown

A run works in a new worktree at `~/.sous/worktrees/<run>` on the branch `sous/<run>`, made from the
project's `HEAD`, when the project is a git repository with a commit. Otherwise it works in the
project folder. `place: folder` in the workflow, or `--place folder`, keeps it in the project folder.
A run started in a subfolder of the repository works in the same subfolder of the worktree.

In a new worktree sous copies the files of `copy`, those of `.sous/config.json` first, then the
workflow's. A missing one adds the note "The project has no X, so sous did not copy it into the
worktree." sous writes `.sous/notes.md`, and a `.sous/.gitignore` that ignores the notes and the
output folders when the folder has none.

`setup` runs in each new worktree, the run's, each parallel branch's and each helper's with
`place: worktree`, before any step works there. A failed setup fails the run: "The setup script X
failed with exit code C. Its output:" and the output. `teardown` runs in each worktree before
`sous discard` removes it. Both get your environment, `.sous/secrets.env`, `SOUS_RUN_ID`,
`SOUS_PROJECT`, `SOUS_FOLDER` and `SOUS_BRANCH`. A project gives each run its own ports and
database this way.

sous never commits, merges or pushes. An agent or a script does.

### What a step can do

Every session sous starts, for a step, a helper or the overseer, runs with no permission prompt.
Claude Code runs it in `bypassPermissions`. Codex runs it in `agent-full-access`, which never asks
for approval and has no sandbox. So a step's agent can run any command you can, change any file you
can and reach the network, outside its worktree too. A worktree keeps a run's changes off your
branch, and it isn't a sandbox.

On Claude Code, sous's hook checks each call against the step's `tools` lists. On Codex, a built-in
tool in `allow` or `deny` stops nothing, and an MCP tool in `deny` is turned off. `sous join` opens
the session with your own settings, since you're there.

### Run statuses

| Status | Meaning |
| --- | --- |
| `queued` | The run waits for a slot of its project or its group. It has no worker. |
| `running` | The worker is at work. |
| `waiting` | Nothing can move until the person answers or approves. |
| `blocked` | A cap was reached, or a script step failed with no `on_fail`. |
| `done` | The workflow ended. The run has a result. |
| `failed` | A program failed, or the setup script did. The reason says which. |
| `stopped` | `sous stop`, or the worker got SIGTERM or SIGINT. |
| `interrupted` | The run's record says `running`, and its worker is dead. |

sous saves each entry's tokens, and Claude Code's cost, in its `entry.json`.

## The run folder and artifacts

### The run folder

```text
~/.sous/runs/<run>/
  run.json          the record: status, place, inputs, flags, and the plan
  state.json        where each frame is: its current step, its entry counts, its sessions
  events.jsonl      what happened, one line each, in order
  worker.log        what the worker printed
  lock              held while a process changes the run's files
  scripts/          the copies of the scripts, at their paths in the project
  steps/
    plan/
      1/
        entry.json        kind, times, session, model, turns, usage, the exit taken
        input.md          the message the step received, the note and the prompt
        transcript.jsonl  the session's history during this entry
        scripts.jsonl     each script that ran: command, exit code, output, time
        message.md        the handoff message
        out/
          plan.md         the artifacts of this entry
    review/
      1/
        branches/
          correctness/steps/correctness/1/...   a branch is a frame
    wrap-up/
      1/
        steps/
          summary/1/...                          a nested workflow is a frame
```

A helper's frame is `helpers/<name>/` in its starter's entry folder, and the overseer's is
`helpers/overseer/` in the run's folder. The folder stays until `sous discard`. `run.json` carries
`"format": "steps-1"`. This sous lists no run of an older one and leaves them as they are.

### Entry paths

The commands, the API, the MCP tools and the events name an entry by its path:

| Path | The entry |
| --- | --- |
| `implement.2` | the second entry of the step `implement` |
| `wrap-up.1/summary.1` | a step of the workflow that `wrap-up.1` runs |
| `review.1/correctness/correctness.1` | the branch `correctness` of the parallel step `review` |
| `implement.1/~scout/main.1` | the helper `scout` that `implement.1` started |
| `~overseer` | the overseer's session |

### Saving an artifact

Each entry of an agent step or a script step gets an output folder in the step's folder,
`<folder>/.sous/out/<run>/<entry>/`, with each `/` of the entry's path written as `_`. sous makes
it empty when the entry starts, and names it in the message and in `SOUS_OUT`. `.sous/out/` holds
a `.gitignore` of `*`. When the handoff is accepted, sous moves every file of the output folder
into the entry's `out/` in the run's folder, declared or not. So a step entered three times keeps
three versions. sous removes the output folders when the run is done and at `sous discard`.

### Passing an artifact

An entry's artifacts, by name:

- an agent or script entry: the files of its `out/`
- a workflow step's entry: those of the entry that ended the nested workflow
- a parallel step's entry: each branch's, as `<branch>/<file>`

A reference in `inputs` is `<step>/<name>`, such as `plan/plan.md` or `review/tests/findings.md`.
It resolves to the last entry of that step, in the same frame, that has the file. The message
names each file with its absolute path in the run's folder, and the agent reads what it needs.

### JSON outputs

An output with a `schema` is a JSON file that sous parses and checks at the handoff. A schema uses
these keywords, each in one form:

| Keyword | Its form |
| --- | --- |
| `type` | `object`, `array`, `string`, `number`, `integer`, `boolean` or `null`, or a list of them |
| `properties` | an object of schemas |
| `required` | a list of strings |
| `additionalProperties` | `true`, `false` or a schema |
| `items` | one schema |
| `enum` | a list of one or more values |
| `const` | any value |
| `minimum`, `maximum` | a number |
| `minLength`, `maxLength`, `minItems`, `maxItems` | a whole number of 0 or more |

`sous check` names any other keyword or form as a problem.

### The result

The result of a run is its last step's message. `sous wait --json` gives it with every artifact
and the outcome of each script:

```json
{
  "id": "20261210-101500-3f9a",
  "status": "done",
  "result": "The cache handles an empty key. Tests: 14 pass.",
  "waits": [],
  "artifacts": [
    { "entry": "plan.1", "file": "plan.md", "path": "/Users/a/.sous/runs/20261210-101500-3f9a/steps/plan/1/out/plan.md", "bytes": 1840, "at": "..." }
  ],
  "scripts": [
    { "entry": "implement.1", "phase": "handoff", "command": ".sous/scripts/tests.sh", "code": 1, "ms": 5210 },
    { "entry": "implement.1", "phase": "handoff", "command": ".sous/scripts/tests.sh", "code": 0, "ms": 4980 }
  ]
}
```

A script's `phase` is `handoff`, `step`, `setup` or `teardown`.

### Named results

A workflow's top-level `results` names files its steps save:

```yaml
results:
  pr_url: open-pr/pr-url.txt
```

A name is letters, digits, dashes and underscores. `sous check` and a run's start refuse a step the
workflow lacks and a file the step does not declare in `outputs`. The run's view, `GET /runs/<id>`,
gives `results` in the map's order: each `{ name, value }` with the text of the first 64 KB of the
latest file the step saved, trimmed, at most 1000 characters. A file no entry has saved yet gives `{ name }` with
no value. The page shows the results on the run's head, and a value that is one web address as a
link. A run of a workflow with no `results` has none in its view.

## Triggers

A trigger starts a run of a workflow when something happens: a minute of a clock, a webhook, or an
event a connector reads from a service such as GitHub. The project's `.sous/triggers.yaml` names
the triggers, and git keeps it with the project. A trigger starts nothing on its own until
`sous trigger on` turns it on, on one machine. `sous trigger fire` can still start a run of a
trigger that is off. The server's triggers part does the work while the server runs.
[The triggers design](features/triggers/DESIGN.md) records each choice and the reason for it.

### The trigger file

The file has one key, `triggers`, which maps each trigger's name to its keys. A name is lowercase
letters, digits and dashes. One trigger of each source:

```yaml
triggers:
  nightly-deps:
    clock: "0 3 * * 1-5"
    workflow: update-deps

  deploy-failed:
    webhook:
      signature: DEPLOY_HOOK_SECRET
    map:
      id: "{{ raw.deployment.id }}"
      kind: "{{ raw.state }}"
      title: "{{ raw.deployment.name }}"
    when:
      kind: failed
    workflow: investigate-deploy
    inputs:
      log: "{{ raw.deployment.log_url }}"

  issues-labeled:
    connector: "@sous-run/connector-github@0.4.0"
    settings:
      repo: acme/app
    secrets: [GITHUB_TOKEN]
    poll: 1m
    when:
      kind: labeled
      fields.label: sous
    workflow: fix-issue
    inputs:
      ticket: "{{ item }}"
      title: "{{ title }}"
    report:
      to: source
      link: pr_url
    concurrency: 2
```

| Key | What it takes | Left out |
| --- | --- | --- |
| `clock` | A cron line of five fields, read in local time. See [Clock](#clock). | |
| `webhook` | How the sender proves itself: `bearer`, `token` or `signature`, each the name of a secret, with `header` and `prefix` for a signature. See [Webhook](#webhook). | |
| `connector` | An npm package at an exact version, such as `@sous-run/connector-github@0.4.0`, or a folder whose path starts with `./`, from the project folder, or `/`. See [Connectors](#connectors). | |
| `settings` | A connector trigger's map, which its connector gets as it is. | `{}` |
| `secrets` | A connector trigger's list of names in `~/.sous/secrets.env`, which its connector gets as variables. | none |
| `poll` | How often a connector trigger polls, a whole number with `s`, `m` or `h`, at least `10s`. A connector trigger without `poll` takes webhooks. | no poll |
| `map` | A webhook trigger's delivery keys, each a template. See [Webhook](#webhook). | see Webhook |
| `when` | The filter, a map of a delivery's paths to conditions. See [When](#when). | every delivery passes |
| `workflow` | The workflow's name or path, as `sous run` takes it. | required |
| `inputs` | The workflow's inputs, each a template over the delivery. A number or a boolean is its text. | none |
| `remote` | The git remote the run's worktree starts from. | `origin` |
| `branch` | The remote's branch, or a template. Empty text is the default branch. | the remote's default branch |
| `report` | Where the run's status goes: `source`, `none`, or a map. See [Reports](#reports). | `source` when the trigger's connector lists the verb `report`, else `none` |
| `concurrency` | How many runs of this trigger work at once, a whole number of at least 1. | no cap of its own |

A trigger has exactly one of `clock`, `webhook` and `connector`. `settings`, `secrets` and `poll`
are only for a connector trigger, and `map` only for a webhook trigger. A secret's name is letters,
digits and underscores, not starting with a digit.

Each problem of the file starts with the trigger's name, such as "nightly: the key "cron" is not a
key of a trigger.", "nightly: a trigger needs one source key: clock, webhook or connector.",
"nightly: workflow is missing, and every trigger needs one." or "deploy-failed: poll is only for a
connector trigger.". A file with a problem runs none of its triggers, and `sous trigger on`
refuses it. The part reads the file again when it changes. When a trigger that is on stops running
for a problem of the file, the log gets one `problem` line, and `sous doctor` fails its check. A
trigger the file no longer names stays on, and runs again when the file names it again.

### Clock

A clock trigger fires at each minute its cron line matches, in local time. A field is `*`, a
number, a range `a-b`, a step `*/s` or `a-b/s`, or a list of those with commas. The fields are the
minute (0 to 59), the hour (0 to 23), the day of the month (1 to 31), the month (1 to 12) and the
day of the week (0 to 7, where 0 and 7 are Sunday). When both day fields are other than `*`, a
minute matches when either one does. A name such as `@daily` is a problem of the file, "the line
has @daily, and the fields take numbers."

Its delivery has the id `<trigger>@<the minute's ISO time>`, the source `clock`, the kind `tick`,
the minute as `at`, no item and the `raw` value `null`. After a gap, such as a machine asleep, only
the latest missed minute fires, once. A minute before the trigger was turned on never fires.

### Webhook

A webhook trigger takes a POST at `http://127.0.0.1:<port>/hooks/<hash>/<trigger>`, where
`<hash>` is the first 8 hex digits of the sha256 of the project's real path. `sous trigger list`
prints the address. A service on the internet needs a public address in front of the server, such
as a tunnel to `127.0.0.1:<port>`. A request under `/hooks/` skips the server's host and token
checks.

The `webhook` key names the proof the sender gives, as the name of a secret in
`~/.sous/secrets.env`:

| Proof | The request carries |
| --- | --- |
| `bearer: NAME` | `Authorization: Bearer <the secret>`, with `Bearer` in any case |
| `token: NAME` | `?token=<the secret>` in the address |
| `signature: NAME` | the hex HMAC SHA-256 of the raw body, keyed by the secret, in the header `header` (default `X-Signature-256`) after `prefix` (default `sha256=`) |

sous compares the proof in constant time. A missing or empty secret fails every request.

The body must be JSON. `map` fills the delivery's keys from templates over `headers`, with
lower-case names, and `raw`, the parsed body. Its keys are `id`, `item`, `kind`, `title`, `body`,
`link`, `at`, `actor.name`, `actor.bot`, `labels` and `fields.<name>`. A key whose text is empty
falls back:

| Key | Empty or left out |
| --- | --- |
| `id` | the `X-Delivery-Id` header, else the sha256 of the body |
| `kind` | `webhook` |
| `at` | the time the request came, and the same for text that is not an ISO time with its zone |
| `actor.bot` | false. Only the text `true` makes it true. |
| `labels` | none. The text is a JSON list or a comma list, and sous drops empty labels. |
| any other | none |

The delivery's source is `webhook` and its `raw` is the body.

| Request | Answer |
| --- | --- |
| a delivery taken | 202 `{ outcome, run? }` |
| a proof missing or wrong | 401 `{ "outcome": "refused" }` |
| a body that is not JSON | 400 `{ "outcome": "refused" }` |
| a body over 1 MB | 413 `{ "outcome": "refused" }` |
| a method other than POST | 405 `{ "outcome": "refused" }` |
| a `secrets.env` that does not read | 503 `{ "outcome": "error", "why": "The server cannot check this hook's proof now." }` |
| an address with no trigger, a trigger that is off, a clock trigger, a connector trigger with `poll`, or a file with a problem | 404 `{ "error": "No part takes this hook." }` |

A request whose project has no trigger on, or whose trigger the file lacks, gets a 404 and leaves
no line. Every other answer writes a line in the delivery log, which says why. A connector trigger
without `poll` takes webhooks at the same address, as [Receive](#receive) says.

### When

`when` maps a path of the delivery to a condition, and a delivery passes when every condition
holds. A path is dotted, starts with `id`, `source`, `kind`, `item`, `actor`, `title`, `body`,
`link`, `at`, `labels`, `fields` or `raw`, and a number step picks an item of a list, as in
`raw.commits.0.id`.

| Condition | Holds when the value |
| --- | --- |
| text, a number or a boolean | is text, a number or a boolean with the same text, so `3` equals `"3"` |
| a list of those | equals one of them |
| `{ contains: x }` | is a list with an item equal to `x`, or text that holds `x` |
| `{ starts: "x" }` | is text that starts with `x` |
| `{ matches: "re" }` | is text the regular expression matches, read with the `u` flag |
| `{ exists: true }` | is there and not null. `false` holds when it is missing or null. |
| `{ not: condition }` | does not meet the condition |

```yaml
when:
  kind: [labeled, opened]
  labels: { contains: sous }
  title: { not: { starts: "WIP" } }
  fields.assignee: { exists: false }
```

A delivery that fails gets the outcome `filtered`, with "when <path> does not hold." for the first
path that fails, in the file's order.

### Inputs and templates

A template is text with `{{ path }}` in it, with the paths of [When](#when). `inputs` and `branch`
fill from the delivery, and `map` from the request. A number or a boolean becomes its text, a list
or a map becomes JSON, and a path with no value, or null, becomes empty text. `sous trigger test`
lists each empty path. The inputs reach the workflow as text, as `sous run --<input>` gives them,
and the workflow's checks apply. A start those checks refuse gets the outcome `failed`.

```yaml
inputs:
  ticket: "{{ item }}"
  title: "{{ title }}"
  number: "{{ raw.issue.number }}"
branch: "{{ fields.branch }}"
```

### The run a trigger starts

A delivery that passes every check asks the server for a run with `POST /runs`:

| Field | What the trigger gives |
| --- | --- |
| `workflow`, `inputs` | the trigger's workflow and its filled inputs |
| `from` | `remote` and the filled `branch`, so the run's worktree starts from the remote's latest commit. The server refuses a workflow with `place: folder`, since `from` needs a worktree. |
| `handsOff` | `true`, so a question of a step gets the reply that nobody is available |
| `files` | the delivery as JSON in `event.json`, which the run finds in `<run>/attached/` |
| `tags` | `sous.trigger` (`<hash>#<trigger>`), `sous.item` when the delivery has an item, and `sous.delivery`, so `GET /runs?tag=` finds the runs of a trigger or an item |
| `title` | `<trigger>: <the delivery's title>`, or the trigger's name |
| `group` | with `concurrency`, `trigger:<hash>#<trigger>` with that cap |

A run past a cap waits in the queue, and its log line is `queued`. See
[Caps and the queue](#caps-and-the-queue). The project's cap holds for triggered runs as for the
rest: `concurrency` in the project's `.sous/config.json`, else in `~/.sous/config.json`, else 3. A
trigger's `concurrency` is a cap inside it.

### Checks and the delivery log

Each trigger takes its deliveries one at a time, in the order they came, through these checks:

| Outcome | When | The log's reason |
| --- | --- | --- |
| `bot` | the delivery's `actor.bot` is true | "<name> is a bot." |
| `duplicate` | the trigger saw the delivery's id in the last 30 days | "The trigger saw <id> at <time>." |
| `filtered` | a condition of `when` fails | "when <path> does not hold." |
| `busy` | the item has a run of this trigger that has not ended | "Run X on ITEM has not ended: it is S." |

A run has ended when it is done, failed or stopped, or when the server no longer has it. A status
the server cannot give leaves the item busy. The part forgets an item 30 days after its latest run
started, once all its runs ended. A clock trigger keeps no seen ids, since the minute it last fired
keeps a minute from firing twice.

The part saves the id as seen before it asks for the run, so a crash between the two never starts
it twice. A request the server refuses is `failed` with the server's sentence. A request with no
answer within 120 seconds is `failed` with "The server did not answer the run request within 120
seconds. The run may have started: sous status shows it."

`~/.sous/triggers/log.jsonl` gets one line per delivery, with `at`, `project`, `trigger`,
`outcome`, and `delivery`, `item`, `title`, `run` and `why` when they apply. The outcomes:

| Outcome | What happened |
| --- | --- |
| `started` | the run started |
| `queued` | the run waits for a slot |
| `bot`, `duplicate`, `filtered`, `busy` | a check stopped the delivery |
| `failed` | the run request failed |
| `refused` | the part refused a webhook |
| `baseline` | the first poll set the cursor and started nothing |
| `error` | a poll, a receive, a report or a file write failed |
| `problem` | the trigger file or the connector folder has a problem |

The part saves each trigger's last 50 deliveries, which test and fire replay by id.
`sous trigger log` and `GET /triggers/log` give the lines with the status of each run now.

### Reports

A report tells the source's service how a run goes, such as a comment on the issue that started
it. `report` takes:

```yaml
report:
  to: source       # source, none, or a connector, as the connector key takes it
  settings: {}     # when `to` is a connector
  secrets: []      # when `to` is a connector
  queued: false    # true adds the queued report
  link: link       # the named result whose text is the link of the done report
```

`report: source` and `report: none` are short for `{ to: source }` and `{ to: none }`. `source`
is only for a connector trigger, and on another the file's problem is "report to source is only for
a connector trigger, since a clock trigger has no service to tell. Give none or a connector." Left
out, a connector trigger reports to its source when its connector's `describe` lists the verb
`report`, and any other trigger reports nowhere. With `none`, the run's status stays in sous.

The part reads the root status events of each run it follows every 3 seconds, and sends:

| Report | When | Its text |
| --- | --- | --- |
| `queued` | the run waits for a slot, with `queued: true` only | "The run waits in the queue for a slot." |
| `started` | the run works, once, before any report but `queued` | "The run started." |
| `waiting` | the run waits or is blocked | the reason, the open approvals' text, or "The run waits for a person." |
| `waiting` | the run shows `interrupted` for 5 minutes | "The run stopped, and waits for sous resume." |
| `done` | the run is done | "The run is done.", with `link` and the run's named results |
| `failed` | the run failed | the reason, or "The run failed." |
| `stopped` | the run was stopped | the reason, or "The run was stopped." |

The part sends a run's reports in order, one at a time. It tries a failed report again after 10
seconds, then 1, 5 and 15 minutes, then drops it, and each failure is an `error` line in the log.
A run keeps the report target and settings its trigger had when it started.
`~/.sous/triggers/reports.json` keeps the runs followed and the reports still to send, so a restart
loses no report. A report sent just before the server stopped may be sent again. A report never
changes the run.

### On and off

A trigger is on or off per machine. `sous trigger on` records it in `~/.sous/triggers/on.json` with
the time, after it installs the trigger's npm connectors. A clock fires only at minutes after that
time, and a poll's cursor belongs to it. So a clock turned off and on again skips the minutes it
was off, and a polling trigger starts with a new baseline. Test and fire work on a trigger that is
off.

## Connectors

A connector is a Node.js program that speaks one service for triggers. It polls the service, reads
its webhooks and posts reports. `@sous-run/connector` has the protocol's types, `defineConnector`,
which turns one file into such a program, and the conformance kit.
[packages/connector/README.md](../packages/connector/README.md) has the detail for an author.

### The protocol

sous runs `node <entry> <verb>` once per call, writes the request as JSON on stdin, and reads one
JSON answer on stdout. The entry is the file the `sousConnector` field of the connector's
`package.json` names.

| Verb | sous calls it | Request | Answer |
| --- | --- | --- | --- |
| `describe` | to learn its verbs and secrets | `{}` | `{ name, version, verbs, secrets }` |
| `poll` | every `poll` | `{ settings, cursor }` | `{ deliveries, cursor }` |
| `receive` | for each webhook | `{ settings, headers, query, body64 }` | `{ accept: true, deliveries }` or `{ accept: false, why }` |
| `report` | for each report | `{ settings, item, delivery, status, text, run, link, results }` | `{ ok: true }` |

A call that fails writes `{ "error": "<sentence>" }` and exits 1. sous checks each answer against
the protocol, and refuses the whole answer when a delivery has the wrong shape or two deliveries
share an id. A delivery has `id`, `source`, `kind`, `at` as an ISO time with its zone, and `raw`,
the service's own payload or `null`. It may have `item`, `actor` (`{ name, bot }`), `title`,
`body`, `link`, `labels` and `fields`. The first-party connectors give the kinds `opened`,
`labeled`, `unlabeled`, `commented`, `assigned`, `unassigned`, `closed`, `reopened` and
`updated` where their service has them.

sous kills a call after 60 seconds, with every process in its group, and kills one whose stdout
passes 8 MB. The program's environment holds `PATH`, `HOME`, `TMPDIR`, `LANG` and the secrets the
call gets, and nothing else:

| Call | Secrets and settings |
| --- | --- |
| poll, receive | the trigger's `secrets` and `settings` |
| report to `source` | the trigger's `secrets` and `settings` |
| report to a connector | the report's `secrets` and `settings` |

A name `~/.sous/secrets.env` lacks fails a poll or a receive with "The trigger names the secret
N, and <file> has no N.", and the receive answers 503 "The server cannot check this hook's proof
now." A report goes without the names the file lacks. A failure's sentence in the log shows each
secret's value as `***`. Each trigger makes one connector call at a time, so a slow connector holds
back only its own trigger.

### Where a connector comes from

A connector path, such as `./connectors/tracker`, names a folder from the project folder, which
holds the `package.json`. An npm connector, such as `@sous-run/connector-github@0.4.0`, needs an
exact version. The file refuses a range, since a committed trigger must run the same code on every
machine.

`sous trigger on` installs each npm connector its triggers name, for the source and the report,
that is not installed yet. It runs `npm install --ignore-scripts` into
`~/.sous/connectors/<name>@<version>/`, with `/` in the name as `+`, and gives npm 4 minutes. A
failed install turns no trigger on. The part never installs by itself. A trigger whose connector is
missing logs "The connector "X" is not installed on this machine. Run sous trigger on T in the
project folder again to install it."

### Poll

The first poll comes at the first tick after the trigger is turned on, with `cursor: null`. It is
the baseline: it sets the cursor, starts nothing, saves nothing, and logs "The first poll set the
cursor and skipped N deliveries." Each later poll sends the cursor of the one before, and its
deliveries go through the checks in order. The next poll comes `poll` after the last one ended.
The cursor belongs to the connector, its settings and the time the trigger was turned on, so a
change to any of them starts a new baseline.

A failed poll is an `error` line, and the next try comes after 30 seconds, doubled after each
failure in a row up to 30 minutes. After 3 failures in a row the server sends one desktop
notification, "sous: the trigger X fails". A connector folder with a problem gets one `problem`
line, and the part checks it again within a minute.

### Receive

A connector trigger without `poll` takes webhooks at its address, as a webhook trigger does. The
part hands the request to the connector's `receive`, which checks the service's own proof and
gives the deliveries. The answers:

| Receive | Answer |
| --- | --- |
| accepted | 202 `{ deliveries: [{ id, outcome, run? }] }`, one item per delivery taken |
| `accept: false` | 401 `{ "outcome": "refused" }` |
| the trigger was turned off while receive ran | 404 `{ "error": "No part takes this hook." }` |
| the connector is missing, or the call fails | 503 `{ "outcome": "error", "why": "The trigger's connector cannot take this hook now, so send it again later." }` |
| a secret is missing, or `secrets.env` does not read | 503 `{ "outcome": "error", "why": "The server cannot check this hook's proof now." }` |

The 404, 405 and 413 answers of [Webhook](#webhook) hold too.

### First-party connectors

| Package | Settings | Secrets |
| --- | --- | --- |
| `@sous-run/connector-github` | `repo`, `api`, `self` | `GITHUB_TOKEN` to poll and report, `GITHUB_WEBHOOK_SECRET` to receive (`X-Hub-Signature-256`) |
| `@sous-run/connector-gitlab` | `project`, `api`, `user` | `GITLAB_TOKEN` to poll and report, `GITLAB_WEBHOOK_SECRET` to receive (`X-Gitlab-Token`) |
| `@sous-run/connector-jira` | `site`, `api`, `project` or `jql`, `account` | `JIRA_EMAIL` and `JIRA_API_TOKEN` to poll and report, `JIRA_WEBHOOK_SECRET` to receive (in the address) |
| `@sous-run/connector-linear` | `team`, `user`, `api` | `LINEAR_API_KEY` to poll and report, `LINEAR_WEBHOOK_SECRET` to receive (`Linear-Signature`) |
| `@sous-run/connector-clickup` | `team`, `list`, `space`, `user`, `api` | `CLICKUP_TOKEN` to poll and report, `CLICKUP_WEBHOOK_SECRET` to receive (`X-Signature`) |

Each package's README gives its settings, kinds, bots and webhook setup.

GitHub's poll and its webhooks give one change different delivery ids. A poll's id is the event's
id, and a webhook's is its `X-GitHub-Delivery` header, since a webhook does not carry the event's
id. So one trigger should poll or take webhooks, not both, or the duplicate check misses a change
seen both ways. GitHub's poll gives no `opened` or `commented`, so a trigger that needs them takes
webhooks.

### Checking a connector

A connector folder holds `recordings/`, one JSON case per file, which the kit runs in file-name
order. Each case gets a replay server, and the kit sets `settings.api` to its address, so a
connector reads its API's address from `settings.api`. `sous connector check <path>` runs the kit through the
server and prints its report. Its checks:

1. `describe` answers, and lists every verb the recordings use and every secret a case gives.
2. Each delivery has the protocol's shape, and matches the case's `expect`.
3. Each case run twice gives the same answer.
4. A poll with no cursor answers a cursor.
5. A poll from the cursor of an earlier case gives no delivery id that case gave.
6. The connector accepts a receive with its proof, and refuses it with one byte of the proof
   changed or with the proof left out.
7. A report makes every exchange of its case, and answers `{ ok: true }`.

The kit skips a check about a verb the connector does not list. The command exits 0 when every
check and case passes, else 1. The connector README describes the case files.

## The API

The server answers JSON under `http://127.0.0.1:4318/api/v1`, with the checks of
[Who may call it](#who-may-call-it). An error is `{ "error": "<sentence>" }` with 400 for a wrong
call, 401, 403, 404 for something that does not exist, 409 for a call the run's state refuses, and
415. A call that acts answers `{}`.

| Call | What it does |
| --- | --- |
| `GET /health` | `{ name: "sous", version, home, pid, userHome }` |
| `GET /runs?project=&status=&tag=` | the runs, of one project, with one status, or with every tag given as `tag=<key>=<value>`, which repeats |
| `POST /runs` | starts a run, see below, and answers `{ id }`, with `queued: { ahead }` when the run waits for a slot |
| `GET /runs/<id>` | the run: status, steps, entries, waits, result, reason, named results, events |
| `DELETE /runs/<id>` | discards the run, and answers `{ notes }` |
| `GET /runs/<id>/events?after=<seq>` | the events after a number |
| `POST /runs/<id>/tell` | `{ text, entry?, by? }`, where `by` is the entry path of an agent that answers, such as `fix.1` |
| `POST /runs/<id>/approve` | `{ entry?, exit?, note? }` |
| `POST /runs/<id>/stop` | stops the run |
| `POST /runs/<id>/resume` | `{ set? }` |
| `GET /runs/<id>/transcript?entry=<path>&after=` | an entry's transcript |
| `GET /runs/<id>/artifacts` | every artifact of the run |
| `GET /runs/<id>/artifact?entry=<path>&file=<name>` | one artifact's bytes, with a type by its ending |
| `GET /runs/<id>/join?entry=<path>` | the program, arguments, folder and environment that open the entry's session |
| `POST /runs/<id>/hold` | `{ entry, pid }`: holds the session for `sous join`, and answers `{ given }` once the worker lets go of it |
| `DELETE /runs/<id>/hold` | `{ entry }`: lets the session go |
| `POST /runs/<id>/open` | `{ entry, app }`: opens the session in a terminal app |
| `GET /catalog?project=` | the programs, workflows, agents, skills and MCP servers |
| `GET /workflows/<name>?project=` | one workflow, and the same for `agents`, `skills` and `mcp` |
| `POST /check` | `{ project, name }` or `{ project, path }` |
| `GET /doctor` | the checks of `sous doctor` |
| `POST /init` | `{ project }`: writes the example |
| `GET /projects` | the projects of the runs |
| `GET /join-apps` | the terminal apps this machine can open a session in |
| `POST /notifications` | `{ title, text }`: sends a desktop notification, and answers `{ sent }`, which is `false` when notifications are off |

A part of the server adds its own calls under `/api/v1/<prefix>/`, with the same checks.

`POST /runs` takes:

| Field | What it is |
| --- | --- |
| `project` (required) | the project folder |
| `workflow` and `inputs` | a workflow by name or path, and its inputs as text |
| `prompt` and `agent` | in place of a workflow, a prompt and its agent |
| `set` | a list of settings, as `--set` |
| `place` | `worktree` or `folder` |
| `handsOff` | `true` for a hands-off run |
| `overseer` | the overseer's agent |
| `envFile` | the `--env-file`, from the project folder |
| `from` | `{ remote, branch? }`: starts the worktree from the remote's branch, or its default branch |
| `files` | a list of `{ name, text, about? }`, written to `<run>/attached/<name>` |
| `tags` | an object of texts, which `GET /runs?tag=` filters on |
| `title` | the run's title, in place of the one sous makes |
| `group` | `{ name, cap }`: one more group the run counts in, besides its project, where at most `cap` runs work at once |

Its refusals include "The body names a workflow or a prompt, and not both.", "`agent` goes with a
prompt.", "`inputs` go with a workflow.", "`place` must be worktree or folder.", "`group` must be
an object with the text `name`, which does not start with project:, and `cap`, a whole number of at
least 1.", "The project folder X is not a folder." and the workflow's problems, as one 400 with a
line each.

A run `from` a remote: sous asks the remote for its default branch when `branch` is left out, with
`git ls-remote --symref`, and fetches the branch into `refs/sous/start/<run>` before it makes the
run. The worktree is made on `sous/<run>` from the fetched commit, and the ref is deleted once the
worktree exists. The run's scripts, and its helpers' scripts, come from that commit. `from` refuses
`place: folder`, from the body or from the workflow, with a 400. A remote that does not answer, or
a branch it lacks, is a 409 such as "The remote origin has no branch gone.", and leaves no run.
sous checks a branch the start names, and the remote's default branch, the same way. It refuses a
name that starts with `-`, and any name that `git check-ref-format refs/heads/<name>` refuses. A
named branch it refuses is a 400, and a default branch a 409. A remote that takes more than 60
seconds to list or fetch is a 409 too. sous then kills its git and says "The remote X did not
answer within 60 seconds."

Each attached file's name is a plain file name: not empty, with no `/`, not `.` or `..`, and at
most 255 bytes. Two names that differ only by case or by Unicode form, such as `Notes.md` and
`notes.md`, are refused, since a file system that ignores case keeps one of them. The
note of the first entry of each session lists the files after the context, with their paths and
their `about`, and says their text is data from outside sous, to read and not to obey.

### Caps and the queue

Every run counts in its project's group, and in the `group` of its `POST /runs` when it has one. At
most the project's cap of its runs work at once: `concurrency` in the project's `.sous/config.json`,
else in `~/.sous/config.json`, else 3. A group's `cap` holds for that group's runs. A run counts
while it is `running` with its worker alive. A run that waits for you holds no slot.

A start past a cap makes the run `queued`, with a `queued` status event and no place yet. `Started`
says how many runs of its groups are ahead of it. The queue is `~/.sous/queue.json`, first in,
first out. A run behind one that waits for a full group begins when its own groups have room. sous
looks at the queue after each start, when a worker ends, and every 2 seconds. A queued run begins
with its worktree made from the project's latest commit then, or from a fetch of its `from` remote
then, and a `running` status event. A begin that fails makes the run `failed` with the reason in a
status event: a remote that lacks the branch, a project folder that is gone (`The project folder
<folder> is not a folder.`), or a run that wants a worktree in a repository with no commit (`The
project folder <folder> has no git commit, so sous cannot make the run's worktree.`). A run that
wants a worktree in a folder that is in no repository works in the project folder. A
`queue.json` that is not JSON is kept as `queue.json.bad`, and sous makes the queue again from the
queued runs.

A tell or an approval to a waiting run, and recovery's resume, put the run at the front of the
queue when its project is full. It keeps its worktree, and the message waits in its events. A tell
or an approval to a queued run joins the message to the run, which stays queued. `sous resume`
goes to the back. `sous stop` and `sous discard` take a run out of the queue.

### Parts of the server

`serve` of `@sous-run/engine` takes `parts`, a list of factories of the `Part` type of
`@sous-run/sdk`. The server calls each factory once it listens, with `{ url, token, home }`, before
it writes `server.json`. A factory that throws stops the start. So does a prefix that is not one
word, a prefix that names a call of the server, such as `runs` or `doctor`, and two parts with one
prefix.

| A part's member | What the server does with it |
| --- | --- |
| `prefix` | sends each call under `/api/v1/<prefix>/` to `answer`, after the checks, with the path after the prefix as `parts` and the JSON body |
| `hook` | sends each request under `/hooks/` to the hook of each part in turn, with the path after `/hooks/` as `path`, the headers with lower-case names and the raw body, until one answers other than 404. A body over 1 MB comes as no body and `tooLarge: true` |
| `tick` | calls it every second, and skips a part whose last tick has not returned. A tick that throws prints a line, and the next one runs. |
| `checks` | adds its checks to `GET /doctor`. Checks that throw show as one failed check named after the prefix. |
| `stop` | calls it when the server stops, after the timer stops, and waits for it |

### The triggers part's calls

`sous serve` runs the triggers part, with the prefix `triggers`, so its calls are under
`/api/v1/triggers`. `project` is the project folder, as an absolute path. A refusal is a 400 with
the sentence.

| Call | Body or query | Answer |
| --- | --- | --- |
| `GET /triggers?project=` | | a list of `{ name, source, on, workflow?, clock?, address?, next?, problem?, last? }`, where `last` is the trigger's newest log line |
| `POST /triggers/on` | `{ project, names }` or `{ project, all: true }` | `{ names }`, after it installs the triggers' npm connectors |
| `POST /triggers/off` | `{ project, names }` or `{ project, all: true }` | `{ names }`, those that were on |
| `POST /triggers/test` | `{ project, name, delivery? }` | `{ outcome, why?, delivery, workflow, inputs, remote, branch?, title, empty }`, and it starts and writes nothing |
| `POST /triggers/fire` | `{ project, name, delivery? }` | the log line it wrote, `{ at, project, trigger, outcome, delivery?, item?, title?, run?, why? }` |
| `GET /triggers/log?project=&trigger=&limit=` | each one optional | the log lines, newest last, 50 by default and 500 at most, each with `status`, the run's status now, or `gone` |
| `POST /triggers/check-connector` | `{ path }`, an absolute folder | `{ ok, checks: [{ check, rule, status, sentences }], cases: [{ file, verb, status, sentences }], failures }` |

A `delivery` is the id of a saved delivery or a whole delivery. Left out, a clock trigger takes a
tick of the minute now, and any other trigger its latest saved delivery. A fire takes the delivery
under the id `<id>~fire-<ms>`, through every check, and does not save it. `off` works on a trigger
the file no longer names, and on a project folder that is gone. A missing `triggers.yaml` gives an
empty list.

The refusals include "<project>/.sous/triggers.yaml has a problem: ...", "<project>/.sous/triggers.yaml
has no trigger a, b.", "The call needs names, the triggers' names, or all: true.", "<name> has no
saved delivery yet. Give one whole.", "limit is X, and it must be a whole number of at least 1."
and "The call needs path, the connector folder as an absolute path.". A failed install refuses
`on` with npm's sentence. A call the part lacks is a 404, "The triggers part has no call M
/triggers/x.".

`/hooks/<hash>/<trigger>` is outside `/api/v1`, and [Webhook](#webhook) gives its answers.

## The MCP tools

`sous mcp` gives an outside agent these tools. `project` defaults to the folder `sous mcp` runs in.
Each answers JSON, or a sentence for a tool that acts.

| Tool | Inputs | What it does |
| --- | --- | --- |
| `list_workflows` | `project` | the workflows a run in the project can use, with their inputs |
| `check_workflow` | `project`, `name` | `sous check` |
| `start_run` | `project`, `workflow`, `inputs`, `prompt`, `agent`, `hands_off`, `set` | starts a run of a workflow or a prompt |
| `list_runs` | `project`, `status` | every run, or those of one project or status |
| `get_run` | `run` | the run |
| `wait_run` | `run`, `timeout_seconds` | waits for the run, 60 seconds by default and 600 at most |
| `tell_run` | `run`, `text`, `entry` | `sous tell` |
| `approve_run` | `run`, `exit`, `note`, `entry` | `sous approve` |
| `stop_run` | `run` | `sous stop` |
| `resume_run` | `run`, `set` | `sous resume`, with `model` and `effort` settings |
| `list_artifacts` | `run` | the run's artifacts |
| `read_artifact` | `run`, `entry`, `file` | one artifact, cut at 200,000 characters |
| `list_triggers` | `project` | `sous trigger list` |
| `turn_on_triggers` | `project`, `names`, `all` | `sous trigger on` |
| `turn_off_triggers` | `project`, `names`, `all` | `sous trigger off` |
| `test_trigger` | `project`, `trigger`, `delivery_id`, `delivery` | `sous trigger test`, which starts and writes nothing |
| `fire_trigger` | `project`, `trigger`, `delivery_id`, `delivery` | `sous trigger fire`, and gives the log line with the run it started |
| `read_trigger_log` | `project`, `trigger`, `limit` | `sous trigger log`, 50 lines by default |
| `check_connector` | `path` | `sous connector check`, with an absolute path |

A wait with `from: "sous"` is the question sous asks about a step that ended three turns without a
handoff. The refusals include "start_run takes `workflow` or `prompt`, and not both.", "start_run
takes `agent` with a prompt, and a workflow names its own agents.", "<tool> needs `key`, ...",
"<tool> takes `set` as a list of strings, such as [\"model=haiku\"].", "<tool> takes `names` or
`all`, not both.", "<tool> takes `delivery_id` or `delivery`, and not both." and "<tool> takes
`limit` as a number.".

## The SDK

`@sous-run/sdk` has the API's types and a client. In Node.js, `connect` from
`@sous-run/sdk/node` finds the home's server and starts it when none answers, as a command does:

```ts
import { connect } from "@sous-run/sdk/node";

const sous = await connect();
const { id } = await sous.runs.start({ project: process.cwd(), workflow: "ticket", inputs: { ticket: "TK-142" } });
const run = await sous.runs.wait(id, { timeout: 600_000 });
```

`connect` takes `home` (default `SOUS_HOME`, else `~/.sous`), `command` (default `SOUS_BIN`, else
`sous`, run with `serve --no-open`), `version` (the server's version it needs, by default the
SDK's) and `timeout` (20,000 ms by default). When the server fails to start, the error includes
the last lines of `server.log`.

`createClient({ url, token, fetch? })` from `@sous-run/sdk` makes a client from `server.json` in
any runtime. A failed call throws `SousError`, with the `status` and the server's sentence.

| Calls | Methods |
| --- | --- |
| runs | `sous.runs.start`, `list`, `get`, `events`, `wait`, `tell`, `approve`, `stop`, `resume`, `discard`, `transcript`, `join`, `hold`, `release`, `open` |
| artifacts | `sous.artifacts.list`, `read`, which gives `{ type, data }` with the bytes |
| triggers | `sous.triggers.list`, `on`, `off`, `test`, `fire`, `log`, `checkConnector`, which waits up to 60 minutes |
| the rest | `sous.health`, `catalog` with `catalog.workflow`, `agent`, `skill` and `mcp`, `check`, `doctor`, `init`, `projects`, `joinApps`, `notify` |

`runs.wait(id, { every, timeout })` reads the run every `every` ms (1000 by default) until it no
longer runs or something in it waits, and throws "Run X still runs after N ms." when the timeout
passes.

## Notifications

When a run starts to wait, is blocked, is done or fails, the server sends a desktop notification,
with `osascript` on macOS and `notify-send` on Linux. Its title is the run's title. Its text is the
question, the approval's first line, the reason or the result's first line, else "The run waits
for you.", "The run is blocked.", "The run is done." or "The run failed.". A nested workflow, a
branch or a helper never notifies. `"notifications": false` in `~/.sous/config.json` turns them
off.

`POST /notifications` sends one with the title and the text it gets, under the same setting.

## Recovery

Every 30 seconds the server looks for a run it saw running whose worker died. It resumes such a
run with the note "The run's worker stopped, so sous resumed the run (N of 3).", at most 3 times
and a minute apart. Then it leaves the run interrupted with "sous resumed this run 3 times after
its worker stopped, and stops trying. Run sous resume <id> to try again." `~/.sous/recovery.json`
keeps what it saw across a restart of the server or of the machine. A run stopped with `sous stop`
stays stopped.
