---
name: sous
description: Start, follow and answer sous runs, and write sous workflows. sous runs a team of Claude Code and Codex agents in the background on this machine. Use whenever the user mentions sous or a sous agent, run or workflow, or asks for a team of agents, or for agents that work in the background or on a schedule, or for a lead that starts its own helpers.
---

# sous

`sous` starts agent sessions in the background on this machine, and they hand work to each other
until the job is done. That job is a run. Treat a run like a subagent you started, with two
differences. It keeps going after this session ends, and it can stop to ask the user something.

A run outlives this session, so what you remember of one may be out of date. When the user asks
about runs, read `sous status --json` before you answer. `sous help` lists every command and flag,
for anything this skill doesn't cover.

## Pick the kind of run

| The user wants | Start it with |
| --- | --- |
| one session on one task | `sous run "<prompt>" --json` |
| one of the project's agents | `sous run --team <agent> "<prompt>" --json` |
| a few agents in a fixed order | `sous run --team a,b "<prompt>" --json` |
| a workflow the project has | `sous run <workflow> --<input> <value> --json` |
| a reviewer that can send work back, a test that must pass between agents, or their own approval before the end | a workflow. Write one first, as "Write a workflow" shows. |
| a task whose shape isn't known yet | `sous run "<task>" --json`. The session starts its own helpers. |
| any of these, in the user's checkout and not a new worktree | add `--place folder` |

`--team a,b` only moves forward. The first agent hands to the second, and the second ends the run.
Nobody can send the work back.

Only `--team` picks an agent. Without it, `sous run writer "Fix it"` starts a plain session with the
prompt "writer Fix it", unless there's a workflow named writer.

Each name in `--team` is an agent file. `sous` looks for `.claude/agents/<name>.md` in the project
and then in the home folder, and then for `.codex/agents/<name>.toml` the same way. A `.md` agent
runs on Claude Code, and a `.toml` agent runs on Codex. A name with no file gets a plain Claude Code
session that knows only the prompt. `--set writer.model=sonnet` or `--set writer.effort=low`
changes one member's session for this run, and a run of one member takes `--set model=sonnet`.
`--set harness=codex` runs a member with no agent file on Codex.

Workflows are Markdown files in `.sous/workflows/` of the project and in `~/.sous/workflows/`. Read
one before you run it. Its `inputs` are the flags it takes, and the text under the frontmatter is
the brief its members get.

Start runs from the project's folder. Each run gets a git worktree of its own on the branch
`sous/<id>`, so the user's checkout doesn't change. Outside a git repository, the run works in the
folder itself. `--place folder` works in the checkout, and `--place worktree` wins over a
workflow's `place: folder`.

## One run from start to end

1. Start it. The command returns at once with the run's id.

   ```sh
   sous run --team writer,reviewer "Add a --version flag to the CLI" --json
   ```

   ```json
   {"id":"20261207-141502-3f9a"}
   ```

   Tell the user the id and what the run will do.

2. Wait for it. In Claude Code, run `sous wait <id> --json` as a background command, and you'll get
   its output when it returns. In Codex or anywhere else, run `sous wait <id> --timeout 540 --json`
   with a shell timeout over 540 seconds, and run it again each time it exits 5. Don't wait with
   `sleep`, and don't call `sous status` again and again.

3. Exit 3 means a member asked the user something.

   ```json
   {"id":"20261207-141502-3f9a","status":"waiting","question":"Should --version print the name too, or only the number?"}
   ```

   Show the user the whole question. Send their answer, then wait again.

   ```sh
   sous tell 20261207-141502-3f9a "Only the number."
   ```

4. Exit 0 means a member handed the run to done.

   ```json
   {"id":"20261207-141502-3f9a","status":"done","result":"Added --version, which prints 0.4.1. Tests pass."}
   ```

   The members say they're finished. That doesn't make the work right, so check it. `sous` itself
   never commits. The members may have committed on the branch, left changes in the run's folder,
   or both.

   - `sous log <id>` prints every message of the run in full.
   - From the project, `git diff HEAD...sous/<id>` shows what the members committed.
   - `git -C <folder> status` shows what they left uncommitted. `folder` is in
     `sous status <id> --json`.

   Then tell the user the outcome, the branch, what you checked and what you didn't.

Every exit of `sous wait`:

| Exit | Means | Do |
| --- | --- | --- |
| 0 | done | Check the work, then report. |
| 1 | failed, or its worker died | Tell the user the `reason`. Once the cause is gone, `sous resume <id>` goes on. |
| 2 | a wrong call, or no run has that id | Read the error. `sous status --json` lists the runs. |
| 3 | waiting for the user | A member asked something, or wants an approval. See the next section. |
| 4 | stopped | Someone ran `sous stop`. `sous resume <id>` goes on. |
| 5 | still running when the timeout passed | Wait again. |

## When a run waits for the user

`question` is what the member asked. With `"approval": true`, the member wants the user to approve
its work, not answer a question.

How much you handle is up to the user:

- **They told you nothing.** The user answers. Show them the question and pass their words on with
  `sous tell <id> "<answer>"`. Run `sous approve <id>` only when they say to approve. If they want
  changes instead, send those with `sous tell`, and the member goes back to work on them.
- **They told you to answer for them.** Start the run with the task alone, so a member still asks.
  When one does, answer with `sous tell`, then tell the user what it asked and what you said.
  Approve for them only if they said that too.
- **They want to stay out of it.** Start the run with `--hands-off`, and the members decide alone
  and write down what they assumed. `--overseer <agent>` has that agent answer for the user
  instead. An approval still waits for a person in both cases.

If the user isn't around and didn't tell you to answer, say the run is waiting for them, and stop.

The user can also answer outside this session. `sous serve` opens a page in the browser with every
run, and `sous join <id> <member>` opens a member's session in their terminal. Give them the
command to type.

## Steer, stop and look

- `sous tell <id> [member] "<text>"` reaches a member, even in the middle of its turn. Use it when
  the user wants the run to change course.
- `sous stop <id>` stops the run and keeps its sessions, and `sous resume <id>` picks it up again.
- `sous status --json` lists the runs, and the ones that need the user come first.
  `sous status <id> --json` adds the run's members, its thread and its `folder`.
- `sous status --tree <id>` prints one line for the run and for each helper under it. Read it
  before `sous status <id> --json`, which prints the whole record and thread.
- `sous catalog` lists the harnesses that are ready, their models, and the saved workflows and
  agents. It takes a few seconds. `--set model=<name>`, `--set effort=<level>` and
  `--set harness=codex` set a run of one session. A value sous doesn't know is refused, and the
  error lists the valid ones.
- Don't merge, push or run `sous discard` unless the user asks. `sous discard <id>` deletes the
  run's worktree and branch, and any uncommitted work goes with them.

## Write a workflow

A workflow is `.sous/workflows/<name>.md` in the project, or `~/.sous/workflows/<name>.md` for
every project. Its frontmatter sets the team and its routes. The text under it is the brief, and
every member gets it.

```md
---
description: Implement a ticket, with tests that must pass and a fresh review
inputs:
  ticket: { type: string, required: true }
start: implementer
team:
  implementer:
    to:
      reviewer: { run: npm test }
  reviewer:
    fresh: true
    to:
      implementer: {}
      person: { approval: true }
      done: {}
---
Implement this ticket: {{ticket}}

The implementer writes the change and its tests, then hands to the reviewer. The reviewer reads
the diff. If something needs fixing, it hands back to the implementer with what to fix. Otherwise
it hands its summary to the person for approval, and once the person approves, it hands to done.
```

What the keys do:

- `start` is the member that gets the brief first.
- `to` lists who a member may hand to. It's a list like `[reviewer, done]`, or a map when a route
  has options. A handoff to `done` ends the run with its message as the result. Within those
  routes, the members decide who goes next.
- `person` is the user. Any member can ask them a question without a route. You need a route to
  `person` only for `approval: true`, which makes the member wait for the user's yes, even in a
  hands-off run.
- `run` on a route is a check. It runs when the member hands off. If it fails, the handoff doesn't
  go through and the member gets the output back. Put the project's tests, lint or build here, so
  no member can skip them.
- `fresh: true` starts a new session at each handoff to that member, so a reviewer never reads its
  own last review.
- Each member is the agent file of the same name. `agent: <name>` picks another file, and
  `model` and `effort` set the member's session. A member with no agent file only knows the brief,
  so the brief must say what it does.
- `inputs` become flags. This one runs as `sous run <name> --ticket "<text>"`, and the brief reads
  the value as `{{ticket}}`. An input takes `type`, `required`, `default` and `description`.
- `place: folder` at the top makes the run work in the project folder instead of a new worktree.
  Use it for a workflow that only reads, or that writes files git ignores.

You'll rarely need these. `copy: [.env]` copies files git ignores into the new worktree.
`helpers: false` on a member keeps it from starting helper runs. `sous: [run, status]` on a member
or at the top lists the only `sous` commands it may call, and `sous: false` allows none.

Write the brief as you'd brief a colleague: the task, what each member does, and what done looks
like.

Save the file and run `sous check <name>`. Give it a value for each required input, such as
`sous check ticket --ticket "Fix the count"`. Fix what it reports until it passes. Then show the
user the file, and start a run only if they asked for one.

## Run a workflow on a schedule

An `on:` block in the frontmatter starts the workflow on a cron line, in the machine's local time.

```md
---
description: Each hour, start a ticket run for each ticket that's ready
place: folder
sous: [run, status]
on:
  schedule: "0 * * * *"
  hands_off: true
team:
  scout:
    to: [done]
---
List the tickets that are ready. For each one, mark it as taken, then start
`sous run ticket --ticket "<its text>"`. Hand to done with each ticket and the id of its run.
```

- `schedule` has five fields: minute, hour, day of month, month, day of week. It takes numbers,
  `*`, ranges and steps like `*/15`. Keep it in quotes.
- Nobody's there to answer a scheduled run, so put `hands_off: true` in the `on:` block, or
  `overseer: <agent>` to have that agent answer.
- `inputs: { label: bug }` in the block gives the run its inputs.

`sous schedule on <name>`, run from the project, turns the schedule on. After any change to the
`on:` block, run it again. `sous schedule off <name>` turns it off, and `sous schedule --json`
lists every schedule with its next time, its last run and its last skip.

Schedules fire only while `sous serve` runs. If a command says "Nothing fires schedules now", tell
the user to run `sous serve`, or `sous service install` to start it at each login. Don't install
the service unless the user asks.

The example is a scout, a scheduled run that finds work and starts one run per item. Give a scout
`place: folder` and `sous: [run, status]`, so it can't do anything else with `sous`. Have it claim
each item before it starts the run, for example by moving the ticket to In Progress, so the next
scout skips it.

## Lead with helpers

If you're a member of a run, you have the tool `start`. A helper is a run of its own that reports
to you and stops when your run ends. Start as many as the task needs, and no more. `sous run`
from your shell is different. It starts a run nobody waits for.

### Pick the shape

Pick the smallest shape that does the job.

| The work | The shape | As a member | From your own session |
| --- | --- | --- | --- |
| A side task, and only you need its result | One helper | `start` | `sous run` |
| Parts that don't need each other, like three proposals or one ticket each | One helper per part | `start` once per part, all in one turn, then end your turn | `sous run` once per part |
| Agents that must talk to each other or loop, like a builder and a reviewer, for this task only | A team on the fly | Write the file, `sous check <path>`, then `start` with its path | Write the file, `sous check <path>`, then `sous run <path>` |
| A shape you'll use again, or one that already exists for the job | A saved workflow | `start` with its name | `sous run <name>` |

Run `sous catalog` first. If a saved workflow fits, use it, and give its inputs in `inputs`. An
existing workflow comes before a new one.

For a team on the fly, write a workflow file as "Write a workflow" shows, in a folder from
`mktemp -d`, never in `.sous/workflows`. Run `sous check <path>`, then call `start` with the path
as `name`. Start the same file as often as you need. Leave `model`, `effort` and `harness` out of
the file and give them in `set`, where sous checks them.

Save a new workflow only when the shape will be used again after this task. Write it to
`.sous/workflows/<name>.md` in your folder, start it by that path, and name it in your result.

`name` is a saved workflow, else an agent, else a plain session of that name. The reply says
which you got. If it says "a plain session" and you meant an agent, stop it and start again.

### What it runs on

- `set: ["model=opus", "effort=high"]` sets a helper of one member.
- `set: ["harness=codex"]` puts a plain session on Codex. An agent runs on its file's harness.
- `set: ["reviewer.model=sonnet"]` sets one member of a workflow.

Pick only values `sous catalog` lists. A wrong one is refused with the list, so pick again.

### Share the folder or isolate

A helper works in your folder unless you say `place: "worktree"`.

- Share when helpers only read, or each writes files the others don't touch.
- Isolate when several write code at once, or when you'll pick one result.

A worktree helper gets the branch `sous/<its run id>`, made from your last commit. Your
uncommitted changes aren't in it, so commit first. It commits on its branch. To take its work,
look, then merge from your folder:

```sh
git log --oneline HEAD..sous/<id>
git -C <its folder> status --short     # what it forgot to commit
git merge sous/<id>
```

Leave the other helpers' branches. They go when the user discards the run.

### The prompt

A helper knows only its prompt, and its workflow's brief. Say what to do, what done looks like
and what to send back. Ask for a short answer. For a long result, have it write a file and send
the path and ten lines. Put in `why` one line on why this helper and this shape. The user reads
it on the page.

### While they work

To wait for your helpers, end your turn with no handoff. Your next turn starts when a message
comes from one of them: its result, its failure, its stop or its question. The note above the
message gives the helper's run id and how many helpers still work. A handoff to `person` asks the
user a question, so never use it to wait.

- A question. If the brief, the notes or the user's words settle it, answer with
  `sous tell <run id> "<answer>"`. If only the user can decide, ask with `handoff` to `person`,
  then pass the answer on with the same command. In a hands-off run nobody answers you, so
  decide, write what you assumed in the notes, and answer.
- New words from the user. Pass them to each helper they change, with
  `sous tell <run id> [member] "<text>"`. The helper reads them at its next step.
- `sous status --tree $SOUS_RUN_ID` prints one line per helper, and `sous log <run id>` one
  helper's messages. Read no more than you need.
- `sous stop <run id>` stops a helper you no longer need. You get a message that it stopped.

A handoff to done ends your run and stops every helper that still works. Hand to done only once
you have the results you need, or once you choose to stop the rest, such as when the first good
result wins.

### Ask first, or decide

Decide alone how many helpers to start, what each runs on and where it works. Ask the user first
when the brief says to show your plan, when two readings of the task lead to different shapes,
or when the plan reaches outside the run's folders and can't be undone, such as a push or a
merge to main. To ask, hand your plan to `person` and start nothing until the answer comes. In a
hands-off run the reply says nobody is there. Then go on.

## If you're a member of a run

You're a member of a run when `SOUS_MEMBER` and `SOUS_RUN_ID` are set in your shell. Follow the
run's brief. A workflow can limit which `sous` commands you may call, and a refused call exits 2
with a message that starts "The member". Do the work without that command. Never unset
`SOUS_MEMBER` or `SOUS_RUN_ID` to get around it. If your workflow has a `sous:` line, a lead needs
`status`, `tell`, `stop`, `log` and `catalog` in it.
