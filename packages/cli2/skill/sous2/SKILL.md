---
name: sous2
description: Start, follow and answer sous2 runs, and write their workflow files. sous2 is the next version of sous, installed beside it. It runs a team of Claude Code and Codex agent sessions in the background on this machine, step by step, as a YAML workflow says. Use when the user mentions sous2, or a run or a workflow of sous2.
---

# sous2

`sous2` runs agent sessions in the background on this machine. A workflow file lists the steps,
each step is a session of an agent, a script, an approval, another workflow or parallel branches,
and the run moves from step to step until it is done. That whole job is a run. Treat a run like a
subagent you started, with two differences: it keeps going after this session ends, and it can
stop to ask the user a question or to wait for their approval.

A run outlives this session, so what you remember of one may be out of date. Read
`sous2 status --json` before you say anything about the user's runs. `sous2 help` lists every
command and flag.

## When to start a run

Start one when the user asks for sous2, for work in the background, or for a job that has steps
with a check between them: a plan that the user approves, tests that must pass, a review that can
send the work back. A quick question or a small edit is faster in this session.

- `sous2 catalog` lists the workflows of the project and of `~/.sous2`, with their inputs, and
  the agents.
- A workflow the project has: `sous2 run <workflow> --<input> <value>`.
- One agent on one task: `sous2 run "<prompt>"`, or `sous2 run "<prompt>" --agent <name>`.
- No workflow yet: `sous2 init` writes a working one, `ticket`, with its agents, a test script and
  the workflow `wrap-up` it calls.

The first word of `run` is a workflow when the project or the home has a workflow by that name, or
when it is the path of a workflow file. Any other words are a prompt, even with a slash in them.

Start runs from the project's folder. A run works in a git worktree of its own unless the
workflow says `place: folder` or you pass `--place folder`.

## One run from start to end

1. Start it. `run` prints the run's id at once.

   ```sh
   sous2 run ticket --ticket "The count is wrong for an empty list."
   ```

2. Wait for it. `wait` returns when the run ends or something in it waits for the user.

   ```sh
   sous2 wait 20261210-101500-3f9a --timeout 600
   ```

   Its exit code says why it returned:

   | Code | The run |
   | --- | --- |
   | 0 | is done. stdout holds the last step's message. |
   | 1 | failed, or its worker ended without saying how. stderr says why. |
   | 2 | was a wrong call, such as a run id that does not exist. |
   | 3 | waits for the user. stdout prints one line for each question or approval, with its entry, as `status` does: `build.1 asks: Which database should I use?` |
   | 4 | was stopped. |
   | 5 | still runs, and the timeout passed. Wait again. |
   | 6 | is blocked, for example a step reached its cap. `sous2 resume <run>` goes on. |

   `sous2 run <workflow> ... --wait` starts and waits in one call, with the same codes.
   `--json` on either prints the result: the status, the last message, what waits, every
   artifact and each script's exit code.

3. On code 3, read what waits with `sous2 status <run>`. It prints the command that answers.
4. When it is done, `sous2 artifacts <run>` lists the files the steps saved, and
   `sous2 artifacts <run> <entry> <file>` prints one.

`sous2 status <run>` shows where each step is and the last events. `sous2 log <run>` prints every
event, and `sous2 log <run> --entry build.1` prints the transcript of one entry. An entry is one
visit of a step: `build.1`, then `build.2` when the run comes back to it.

## Answering and approving

A step that asks waits for an answer. Ask the user, then pass their words on:

```sh
sous2 tell <run> build.1 "Use SQLite."
```

When a step ends three turns in a row without calling handoff, sous asks the user about it, and
`sous2 status` shows "sous asks about build.1:". Answer it with `tell` too.

An approval waits for the user to pick an exit. Show them the files it lists, then:

```sh
sous2 approve <run> --exit approve
sous2 approve <run> --exit revise --note "Split step 3 in two."
```

Left out, `--exit` is the approval's first exit. Never approve for the user unless they told you
to. `tell` without a question sends a message to the step at work. It reaches the agent's running
turn at its next tool call. A stopped, blocked, failed or interrupted run keeps the message until
`sous2 resume`. `sous2 stop <run>` stops a run, and `sous2 resume <run>` starts it again.

`--hands-off` starts a run in which a question gets the reply that nobody is available, and the
agent decides itself. A hands-off run can still wait for the user, on an approval, or when sous asks
about a step that ended three turns in a row without calling handoff. `--overseer <agent>` sends
each question to that agent instead. An approval still waits for the user in a run with an
overseer, and so does a question the overseer leaves three turns in a row with no answer.

## Writing a workflow

A workflow is a YAML file, `.sous/workflows/<name>.yaml` in the project or
`~/.sous2/workflows/<name>.yaml`. An agent is a Markdown file with frontmatter,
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
  and the agent reads the script's output and goes on in the same turn.
- `max_entries` caps how many times a run enters a step, so a loop cannot run forever.
- `defaults` sets the settings of every agent step, such as `agent`, `model`, `effort` or
  `harness`, and a step can set its own.

Run `sous2 check <workflow>` after each change. It names each problem, then each warning, and a
workflow with a problem does not start.

## The MCP server

`sous2 mcp` is an MCP server over stdio with the same actions as tools: `list_workflows`,
`check_workflow`, `start_run`, `list_runs`, `get_run`, `wait_run`, `tell_run`, `approve_run`,
`stop_run`, `resume_run`, `list_artifacts` and `read_artifact`. Add it once with
`claude mcp add sous2 -- sous2 mcp`. `wait_run` waits 60 seconds unless you give
`timeout_seconds`, up to 600, so call it again while the status is `running`.

## When something goes wrong

- `sous2 doctor` says whether git, Node.js, Claude Code, Codex, the home, the server and this skill
  are ready, and what to do about each one that is not.
- `sous2 status <run>` gives the reason of a failed or blocked run. `sous2 resume <run>` goes on
  from where it was. A run keeps the workflow it started with, so a fix to the file needs a new run.
- `sous2 serve` opens the page, where the user can follow the run, answer, approve and join a
  session. `sous2 join <run> <entry>` opens that session in the terminal.
