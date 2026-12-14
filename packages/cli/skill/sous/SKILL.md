---
name: sous
description: Start, follow and answer sous runs, and write sous workflow and agent files. sous runs Claude Code and Codex agent sessions in the background on this machine, step by step, as a YAML workflow says. Use when the user mentions sous, a run or a workflow, asks to run agents in the background, or asks what their runs are doing.
---

# sous

`sous` runs agent sessions in the background on this machine. A workflow file lists the steps,
each step is a session of an agent, a script, an approval, another workflow or parallel branches,
and the run moves from step to step until it is done. That whole job is a run. Treat a run like a
subagent you started, with two differences: it keeps going after this session ends, and it can
stop to ask the user a question or to wait for their approval.

A run outlives this session, so what you remember of one may be out of date. Read
`sous status --json` before you say anything about the user's runs. `sous help` lists every
command and flag.

## When to start a run

Start one when the user asks for sous, for work in the background, or for a job that has steps
with a check between them: a plan that the user approves, tests that must pass, a review that can
send the work back. A quick question or a small edit is faster in this session.

- `sous catalog` lists the workflows of the project and of `~/.sous`, with their inputs, and
  the agents.
- A workflow the project has: `sous run <workflow> --<input> <value>`.
- One agent on one task: `sous run "<prompt>"`, or `sous run "<prompt>" --agent <name>`.
- No workflow yet: `sous init` writes a working one, `ticket`, with its agents, a test script and
  the workflow `wrap-up` it calls.

The first word of `run` is a workflow when the project or the home has a workflow by that name, or
when it is the path of a workflow file. Any other words are a prompt, even with a slash in them.

Start runs from the project's folder. A run works in a git worktree of its own unless the
workflow says `place: folder` or you pass `--place folder`.

## One run from start to end

1. Start it. `run` prints the run's id at once.

   ```sh
   sous run ticket --ticket "The count is wrong for an empty list."
   ```

2. Wait for it. `wait` returns when the run ends or something in it waits for the user.

   ```sh
   sous wait 20261210-101500-3f9a --timeout 600
   ```

   Its exit code says why it returned:

   | Code | The run |
   | --- | --- |
   | 0 | is done. stdout holds the last step's message. |
   | 1 | failed, or its worker ended without saying how. stderr says why. |
   | 2 | was a wrong call, such as a run id that does not exist. |
   | 3 | waits for the user. stdout prints one line for each question or approval, with its entry, as `status` does: `build.1 asks: Which database should I use?` |
   | 4 | was stopped. |
   | 5 | still runs or waits for a slot, and the timeout passed. Wait again. |
   | 6 | is blocked, for example a step reached its cap. `sous resume <run>` goes on. |

   `sous run <workflow> ... --wait` starts and waits in one call, with the same codes.
   `--json` on either prints the result: the status, the last message, what waits, every
   artifact and each script's exit code.

3. On code 3, read what waits with `sous status <run>`. It prints the command that answers.
4. When it is done, `sous artifacts <run>` lists the files the steps saved, and
   `sous artifacts <run> <entry> <file>` prints one.

`sous status <run>` shows where each step is and the last events. `sous log <run>` prints every
event, and `sous log <run> --entry build.1` prints the transcript of one entry. An entry is one
visit of a step: `build.1`, then `build.2` when the run comes back to it.

## Answering and approving

A step that asks waits for an answer. Ask the user, then pass their words on:

```sh
sous tell <run> build.1 "Use SQLite."
```

When a step ends three turns in a row without calling handoff, sous asks the user about it, and
`sous status` shows "sous asks about build.1:". Answer it with `tell` too.

An approval waits for the user to pick an exit. Show them the files it lists, then:

```sh
sous approve <run> --exit approve
sous approve <run> --exit revise --note "Split step 3 in two."
```

Left out, `--exit` is the approval's first exit. Never approve for the user unless they told you
to. `tell` without a question sends a message to the step at work. It reaches the agent's running
turn at its next tool call. A stopped, blocked, failed or interrupted run keeps the message until
`sous resume`. `sous stop <run>` stops a run, and `sous resume <run>` starts it again.

`--hands-off` starts a run in which a question gets the reply that nobody is available, and the
agent decides itself. A hands-off run can still wait for the user, on an approval, or when sous asks
about a step that ended three turns in a row without calling handoff. `--overseer <agent>` sends
each question to that agent instead. An approval still waits for the user in a run with an
overseer, and so does a question the overseer leaves three turns in a row with no answer.

## Writing a workflow

A workflow is a YAML file, `.sous/workflows/<name>.yaml` in the project or
`~/.sous/workflows/<name>.yaml`. An agent is a Markdown file with frontmatter,
`.sous/agents/<name>.md`, and the same file runs on Claude Code and on Codex.

```yaml
inputs:
  ticket: { type: string, required: true, description: The ticket, as text. }
context: |
  This run delivers one ticket: {{ticket}}
steps:
  - id: plan
    agent: planner
    prompt: Read the code the ticket touches and write the plan.
    outputs:
      plan.md: The plan, as numbered steps.

  - id: approve-plan
    approval: Read the plan. Approve it, or send it back with a note.
    inputs: [plan/plan.md]
    to:
      - step: implement
        name: approve
      - step: plan
        name: revise
        when: The plan needs changes. The note says which.

  - id: implement
    agent: implementer
    prompt: Implement the plan with its tests, then commit.
    inputs: [plan/plan.md]
    handoff: [.sous/scripts/tests.sh]
    max_entries: 3
```

- Each step has an `id` and one kind: `prompt` (an agent session), `approval`, `script` or `run`
  (a command), `workflow` (another workflow) or `parallel` (branches at once).
- A step ends when its agent calls the tool `handoff` with its message. With several exits in
  `to`, the agent picks one by its `name`. Left out, `to` is the next step, and after the last
  step the run is done.
- `outputs` are files the step must save. `inputs: [plan/plan.md]` gives a later step that file.
- `handoff` scripts run when the agent hands off. The first one that fails refuses the handoff,
  and the agent reads the script's output and goes on in the same turn. They run on every handoff
  of the step, whatever exit the agent picks.
- A `script` step runs a file of the project, and a `run` step a bash line. Exit code 0 takes
  `to`, and any other code takes `on_fail`. With no `on_fail`, the run is blocked until
  `sous resume`. Its stdout is the message the next step gets.
- `max_entries` caps how many times a run enters a step, so a loop cannot run forever.
- `defaults` sets the settings of every agent step, such as `agent`, `model`, `effort` or
  `harness`, and a step can set its own.
- `{{name}}` puts an input's value in `context`, a prompt, an approval, a `run` line or `with`.
- An agent can start helpers for side tasks with its tool `start`, unless the step says
  `helpers: off`. `helpers: { mode: "on", max: 20 }` raises the cap of 8 helpers per entry.

An agent file is `.sous/agents/<name>.md`, Markdown with frontmatter. The body is the role, and
the frontmatter takes `description`, `harness`, `model`, `effort`, `skills`, `mcp_servers`,
`tools` (`allow` and `deny`), `secrets` and `avatar`:

```md
---
description: Writes the change and its tests.
model: sonnet
effort: high
---
You implement one plan at a time, tests first. Run the tests before you hand off.
```

A step's `agent: implementer` is the first file of that name in `.sous/agents`, `~/.sous/agents`,
then the `.claude/agents` and `.codex/agents` folders. A name with no file is a problem, so leave
`agent` out for a plain session.

Run `sous check <workflow>` or `sous check <agent>` after each change. It names each problem,
then each warning, and a workflow with a problem does not start.

`--set model=opus` or `--set review.effort=high` on `run` changes a setting for one run, and on
`resume` for the rest of it. `--env-file <file>` adds its variables to the run's sessions and
scripts. The project's `.sous/secrets.env` reaches the scripts only, never a session.
A named secret lives in `~/.sous/secrets.env` and reaches only a step whose layers list it, as
`secrets: [GH_TOKEN]` on the step, its agent file or a `defaults`. A workflow's top-level
`results`, such as `pr_url: open-pr/pr-url.txt`, names the files `get_run` gives as results.

## Triggers

A trigger starts a run when something happens: a minute of a clock, a webhook, or an event a
connector reads from a service such as GitHub. The project's `.sous/triggers.yaml` lists the
triggers. A trigger starts nothing on its own until `sous trigger on` turns it on, on this machine,
and the runs it starts are hands-off. `sous trigger fire` can still start a run of a trigger that
is off.

- `sous trigger list` shows each trigger, on or off, with its source, the address its webhooks
  go to, the next minute of a clock and its last line in the delivery log.
- `sous trigger on <name>` turns a trigger on and installs its npm connector, and
  `sous trigger off <name>` turns it off. `--all` takes every trigger. Turn one on only when the
  user asks, since it then starts runs by itself.
- `sous trigger log [<name>]` prints the delivery log, newest last: each delivery's outcome, why,
  and the run it started with that run's status now. `filtered`, `duplicate`, `busy` and `bot`
  say why a delivery started no run.
- `sous trigger test <name>` shows what a delivery would start, with the workflow, the filled
  inputs and the title, and starts nothing. `sous trigger fire <name>` takes the delivery through
  every check now and can start a run, so fire only when the user asks. Both take the trigger's
  latest saved delivery, or a tick of this minute for a clock, unless `--delivery <id>` or
  `--file <path>` gives one.
- `sous connector check <path>` runs the conformance kit on a connector folder and its
  recordings, and prints each failure. It exits 0 when every check and case passes, else 1.

A run with the status `queued` waits for a slot, and begins by itself when one frees. The cap of a
project's runs at once is `concurrency` in its `.sous/config.json`, else in `~/.sous/config.json`,
else 3. A trigger's `concurrency` caps its own runs. `sous run` says how many runs are ahead, and
`sous stop <run>` takes a queued run out of the queue.

The reference has every key of the trigger file and the connector protocol:
https://github.com/AlexMaggioni/sous/blob/main/docs/reference.md#triggers

## The MCP server

`sous mcp` is an MCP server over stdio with the same actions as tools: `list_workflows`,
`check_workflow`, `start_run`, `list_runs`, `get_run`, `wait_run`, `tell_run`, `approve_run`,
`stop_run`, `resume_run`, `list_artifacts`, `read_artifact`, `list_triggers`,
`turn_on_triggers`, `turn_off_triggers`, `test_trigger`, `fire_trigger`, `read_trigger_log` and
`check_connector`. Add it once with `claude mcp add sous -- sous mcp`. `wait_run` waits 60
seconds unless you give `timeout_seconds`, up to 600, so call it again while the status is
`running` or `queued`.

## When something goes wrong

- `sous doctor` says whether git, Node.js, Claude Code, Codex, the home, the server and this skill
  are ready, and what to do about each one that is not.
- `sous trigger log <name>` says why a trigger started no run, and `sous doctor` checks the
  connector and the secrets of each trigger that is on.
- `sous status <run>` gives the reason of a failed or blocked run. `sous resume <run>` goes on
  from where it was. A run keeps the workflow it started with, so a fix to the file needs a new run.
- `sous serve` opens the page, where the user can follow the run, answer, approve and join a
  session. `sous join <run> <entry>` opens that session in the terminal.
