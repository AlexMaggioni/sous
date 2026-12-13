# Steps

This file is the design of the base: sous rebuilt around workflows made of steps. It says what a
workflow file and an agent file hold, what an agent sees in a step, where a run keeps its files,
what the server answers, and what happens to each file and command of the sous before it. The
scope was agreed on 2026-12-10 and is not reopened here. Section 15 lists the choices this design
made where the scope left one open.

The words used throughout:

- A **workflow** is a YAML file: a list of steps.
- A **step** is one unit of work. It is an agent step, an approval step, a script step, a workflow
  step or a parallel step.
- An **exit** is a way out of a step, to another step or to `done`.
- An **entry** is one time the run enters a step. A step that a loop comes back to has several.
- An **artifact** is a file a step saved for the steps after it.
- A **frame** is one running workflow inside a run: the run's own workflow, a nested one, a branch
  of a parallel step, or a helper.

## 1. The goal

One developer on one machine starts workflows by hand and gets an experience as good as Warp
Factories on six moments: write a workflow, launch it, watch and steer it, answer and approve,
trust the checks, and receive the result with proof.

The decisions that bind this design:

- A workflow is a YAML file with a published schema, a list of steps.
- A step is one of five kinds: agent, approval, script, workflow or parallel.
- A step names an agent and has its own prompt, inputs, outputs, skills and MCP servers. A step
  may have no agent.
- Transitions go between steps, with an optional prose `when`. The agent of the current step picks
  the exit. sous takes a single exit without asking.
- Handoff scripts run when an agent tries to leave a step. A failure returns to the same agent in
  the same turn. They run from the copy sous made when the run started.
- A loop is an exit to an earlier step, with an optional cap on entries. A run that reaches the cap
  is blocked and keeps its workspace. The cap is the only limit.
- Steps pass prose and artifacts. sous enforces declared outputs. The agent saves an artifact in
  the step's output folder, sous keeps it in the run's folder, and it stays out of the repository.
- sous has its own agent file, the same for Claude Code and Codex. Defaults apply in layers: step,
  agent, workflow, project, user.
- One local server holds the engine and its API. The page, the CLI, an MCP server and an SDK are
  its clients. Run state stays as files under `~/.sous`.
- The page keeps most of what it has, and the avatars. It gains steps on the graph, a transcript
  view per step and an artifact view.
- Alerts are desktop notifications. Each program's usage figures are saved in the run's files and
  shown nowhere.
- The `--team` chain, the 0.2.0 workflow format and the `sous:` line are removed.

Out of scope: event triggers and schedules, connectors, an always-on server, login and multi-user
features, sandboxes, time and spend limits, a cost view and a desktop app. A run is isolated by a
git worktree.

## 2. The design in fifteen lines

1. A workflow file lists steps in order. A step with no `to` goes to the step after it, and the
   last one goes to `done`.
2. A run is one folder under `~/.sous/runs`, one worker process, and a tree of frames. The root
   frame runs the workflow the person started.
3. Entering an agent step sends its agent one message: the context, what the step received, the
   files to read, the files to write, the exits, then the step's prompt as typed.
4. The agent leaves with the tool `handoff(message, to)`. sous checks the declared outputs, runs
   the handoff scripts, and only then takes the exit. A refusal leaves the turn going.
5. A turn that ends with no handoff and no question is told to continue. sous never guesses that
   an agent is done.
6. An approval step waits for the person, who picks one of its exits and may add a note. A script
   step runs a command and leaves by its exit code.
7. A workflow step runs another workflow as a child frame and returns its last step's message and
   artifacts. A parallel step runs its branches at once, each as a child frame in a worktree of
   its own, and waits for all of them.
8. An agent may start helpers with the tool `start`, when its step allows it. A helper is a child
   frame too.
9. A step keeps its session across entries unless it says `fresh: true`. Steps with the same
   `session` name and the same agent share one.
10. Each entry has a folder: the message it received, its transcript, its scripts' output, its
    handoff message and its artifacts.
11. A run is `running`, `waiting` for the person, `blocked`, `done`, `failed` or `stopped`. A run
    whose worker died shows as `interrupted`.
12. The server is one process on 127.0.0.1. It starts and stops the workers, reads the run
    folders, and answers the API. Every client goes through the API.
13. The CLI starts the server when none answers. The page is served by it. `sous mcp` is an MCP
    server over stdio that calls it. The SDK is the typed client all three use.
14. The new engine is built in `packages/engine`, beside the old one, with a CLI `sous2` and a
    page in `packages/view2`. One switch then makes them `sous` and `packages/view` and deletes
    the old engine.
15. `sous init` writes a working workflow, and `sous doctor` says whether the machine is ready.

## 3. The workflow file

A workflow is a `.yaml` file in `.sous/workflows/` of the project, or in `~/.sous/workflows/`.
`sous run <name>` reads the project's first. A name that ends in `.yaml` or `.yml` is a path.
`.yml` works wherever `.yaml` does.

Its schema is published as JSON Schema in `packages/engine/schema/workflow.schema.json`, which
the package ships. `sous check` applies it and then the rules a schema cannot state, listed in
3.6. A file can name the schema for an editor:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/AlexMaggioni/sous/main/packages/engine/schema/workflow.schema.json
```

### 3.1 A full example

This is the workflow `sous init` writes, `.sous/workflows/ticket.yaml`:

```yaml
name: ticket
description: Plan a ticket, get the plan approved, implement it behind a test script, review it from two sides at once, and wrap it up.
inputs:
  ticket:
    type: string
    required: true
    description: The ticket to deliver, as text.
context: |
  You work on the repository in your folder. This run delivers one ticket:

  {{ticket}}
defaults:
  model: sonnet
steps:
  - id: plan
    agent: planner
    prompt: Read the code the ticket touches and write the plan.
    outputs:
      plan.md: The plan, as numbered steps, each with the files it changes and how to test it.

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
    prompt: Implement the plan with its tests, then commit your work on this branch.
    inputs: [plan/plan.md]
    handoff:
      - .sous/scripts/tests.sh
    max_entries: 3

  - id: review
    parallel:
      - id: correctness
        agent: reviewer
        prompt: Review the last commits for bugs against the plan. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each blocker with its file and line, or "No blockers."
      - id: tests
        agent: reviewer
        prompt: Review the tests of the last commits. Name each behavior of the plan no test covers. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each missing test, or "No blockers."

  - id: decide
    agent: reviewer
    fresh: true
    prompt: Read both findings files and decide whether the change can ship.
    inputs: [review/correctness/findings.md, review/tests/findings.md]
    outputs:
      verdict.json:
        description: Your decision.
        schema:
          type: object
          required: [ship, blockers]
          properties:
            ship: { type: boolean }
            blockers: { type: array, items: { type: string } }
    to:
      - step: implement
        when: A finding is a blocker. Your message lists each one.
      - step: wrap-up
        when: No finding is a blocker.

  - id: wrap-up
    workflow: wrap-up
    with:
      ticket: "{{ticket}}"
```

The nested workflow, `.sous/workflows/wrap-up.yaml`:

```yaml
name: wrap-up
description: Run the tests one last time and write the summary of a delivered ticket.
inputs:
  ticket: { type: string, required: true }
steps:
  - id: last-tests
    script: .sous/scripts/tests.sh
  - id: summary
    prompt: Write the summary of what this run changed for the ticket "{{ticket}}", from the git log of this branch.
    outputs:
      summary.md: What changed, how it was tested, and what the reviewer should look at first.
```

### 3.2 Top-level keys

| Key | Meaning |
| --- | --- |
| `name` | The workflow's name. Default: the file's name without its ending. Letters, digits, dashes and underscores. |
| `description` | One line for the catalog and the page. |
| `inputs` | The run's inputs, by name. Each takes `type` (`string`, `number` or `boolean`), `required`, `default` and `description`. `sous run <workflow> --<input> <value>` gives one. |
| `context` | Text every agent step of this workflow gets once per session, before its first task. Text, or `{ file: <path> }`. |
| `defaults` | The workflow's layer of settings for its agent steps. Section 4.4 lists them. |
| `place` | `worktree` (default) or `folder`. `--place` on `sous run` wins. |
| `copy` | Files git ignores to copy into a new worktree, as today. |
| `steps` | The steps, in order. At least one. |

`{{name}}` in `context`, in a step's `prompt`, in an `approval` text, in `run` and `args`, and in
the values of `with` is replaced by the input's value. Spaces inside the braces are allowed, as in
`{{ name }}`. A name that is no input stays as written, and `sous check` names it. So does
`{{ inputs.name }}`, the form other tools use (decision 113). Any other text between braces, such
as the `{{.Names}}` of `docker ps --format`, stays as written and is no problem.

A text that takes `{ file: <path> }` reads a Markdown file, with the path relative to the workflow
file. sous reads it when the run starts.

### 3.3 Keys of every step

| Key | Meaning |
| --- | --- |
| `id` | Required. The step's name, unique in the file. Letters, digits, dashes and underscores. `done` is reserved. |
| `to` | The exits. A step id or `done` for one exit, or a list of `{ step, when, name }` for several. Left out, the exit goes to the next step in the list, or to `done` for the last step. |
| `inputs` | The artifacts the step gets, each as `<step>/<file>`. Section 7.3 says how a reference resolves. |
| `max_entries` | The cap on how many times a run enters the step. Left out, there is none. |

In an exit of a list, `step` is the target, `when` is prose for whoever picks, and `name` is how
the exit is picked. `name` defaults to the target's id. Two exits to the same target need names.

Exactly one of these five keys says which kind the step is: `prompt`, `approval`, `script` or
`run`, `workflow`, `parallel`.

### 3.4 Keys by kind

An agent step has `prompt`:

| Key | Meaning |
| --- | --- |
| `prompt` | The task, sent as typed after the inputs are filled in. Text, or `{ file: <path> }`. A prompt that starts with a slash command or a skill works as in a session opened by hand. |
| `agent` | The agent file to use, by name. Left out, the layers' `agent` default applies, and with none the step runs as a plain session. |
| `harness`, `model`, `effort` | Settings of the session, over the agent's. |
| `skills` | Skills the session may use, added to the agent's. |
| `mcp_servers` | MCP servers for the session, by name, added to the agent's. A value of `false` drops an inherited one. |
| `tools` | `{ allow: [...], deny: [...] }`, added to the agent's lists. |
| `helpers` | `off`, `on` or `ask`, or `{ mode, max, depth }`. Section 8.3. |
| `fresh` | `true` starts a new session at each entry. Default `false`: the step continues its session. |
| `session` | A name. Steps with the same name share one session. They must resolve to the same agent and harness. |
| `outputs` | The files the step must save, by file name. A value is a description, or `{ description, schema }` for a JSON file. Section 7. |
| `handoff` | The handoff scripts, in order. Each is a script's path, `{ script, args }`, or `{ run: <command> }`. Section 6.4. |

An approval step has `approval`:

| Key | Meaning |
| --- | --- |
| `approval` | What the person reads. Text, or `{ file: <path> }`. |
| `inputs` | The artifacts shown with it. |
| `to` | The exits the person picks from. A single exit is named `approve` unless it says otherwise. |

A script step has `script` or `run`:

| Key | Meaning |
| --- | --- |
| `script` | The path of a script file in the project. sous runs its copy from the run's start. `args` is a list of arguments. |
| `run` | A command line for bash, in place of `script`. |
| `to` | Where the run goes when the command exits 0. |
| `on_fail` | Where the run goes when it exits with another code. Left out, the run is blocked. |
| `outputs` | Files the command must save in `$SOUS_OUT`. |

A workflow step has `workflow`:

| Key | Meaning |
| --- | --- |
| `workflow` | The workflow to run: a name, found as `sous run` finds it, or a path that ends in `.yaml` or `.yml`, relative to this file. |
| `with` | Values for that workflow's inputs. |

A parallel step has `parallel`, a list of branches. A branch has an `id` and the keys of one
agent step, one script step or one workflow step, without `to`, `on_fail` and `max_entries`.
A branch with more than one step is a `workflow`. A branch written as one step is a plan of that
one step, named by the branch's id, and it takes the `context` of the workflow that holds the
parallel step.

### 3.5 What the file no longer takes

The 0.2.0 format is gone: a `.md` workflow, `team`, `start`, routes with `run` and `approval`, the
`sous:` line, a member's `place`, and the `on:` block. `sous check` on a `.md` workflow says "This
is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps. `sous init` writes an
example." Schedules return with event triggers, a later step of the plan.

### 3.6 What `sous check` says

`sous check <workflow>` prints each problem as one sentence and exits 1 when it found one. Warnings
print after the problems and never change the exit code. A workflow with a problem does not run.

Problems:

- a key the schema does not have, or a value of the wrong type, with the keys the place takes
- a step with none or with two of the five kind keys
- a `to`, an `on_fail` or an `inputs` reference that names no step, or a step id used twice
- a list of exits with two exits of the same name
- a step no exit reaches, and a workflow where no path reaches `done`
- an `inputs` reference to a file its step does not declare in `outputs`
- a `{ file }` text, a `script` or a nested `workflow` that is not there, and a workflow that
  contains itself
- an `agent` with no file, and an agent file that does not parse
- a `session` shared by steps that resolve to different agents or harnesses
- a required input that a `with` leaves out, and a `with` value for an input the workflow lacks
- a `{{name}}` that names no input, and a `{{ inputs.name }}` (decision 113)
- an output `schema` that uses a keyword outside the list in 7.4, or a keyword in a form 7.4 does
  not allow
- a model or an effort the harness does not offer, checked as today's `--set` check does

Warnings:

- a step on Codex with `skills`, since Codex takes no list of skills for a session
- a step on Codex with built-in tools in `tools`, since Codex has no switch for them
- a `script` that the last commit lacks, since sous then copies the file from the project folder
- a parallel step in a project that is no git repository with a commit, since the run will not
  start there

## 4. The agent file

### 4.1 The sous agent file

An agent is a Markdown file with frontmatter, `.sous/agents/<name>.md` in the project or
`~/.sous/agents/<name>.md`. The same file runs on Claude Code and on Codex. Its schema is
`packages/engine/schema/agent.schema.json`.

```md
---
description: Writes the change and its tests.
harness: claude
model: sonnet
effort: high
skills: [tdd]
mcp_servers:
  linear:
    command: npx
    args: [-y, "@linear/mcp"]
    env: { LINEAR_API_KEY: "${LINEAR_API_KEY}" }
  docs:
    url: https://mcp.example.com/docs
tools:
  deny: [WebSearch]
avatar: { shape: hex, color: teal }
---
You implement one plan at a time, tests first. Run the tests before you hand off, and say in your
message what you ran.
```

| Key | Meaning |
| --- | --- |
| `description` | One line for the catalog and the page. |
| `harness` | `claude` or `codex`. Left out, the layers below decide, and with none it is `claude`. |
| `model`, `effort` | The session's model and reasoning effort. |
| `skills` | The skills the session may use, by name. |
| `mcp_servers` | MCP servers for the session, by name. A stdio server takes `command`, `args` and `env`. An HTTP server takes `url` and `headers`. `${NAME}` in a value is read from the environment of the run. |
| `tools` | `allow` and `deny`, lists of tool names such as `Bash`, `Bash(git *)` or `mcp__linear__create_issue`. |
| `avatar` | `{ shape, color }`, as today. |

The body is the role instructions. They are added after the program's own system prompt, as
today.

### 4.2 Where a name resolves

A step's `agent: implementer` is the first of:

1. `.sous/agents/implementer.md` in the project
2. `~/.sous/agents/implementer.md`
3. `.claude/agents/implementer.md` in the project, then in the folder `CLAUDE_CONFIG_DIR` names,
   then in `~/.claude/agents`
4. `.codex/agents/implementer.toml` in the project, then in `~/.codex/agents`

So an existing Claude Code or Codex agent file stays usable by name. From a Claude Code file sous
takes the body, `model`, `effort`, `tools`, `disallowedTools`, `skills`, the inline servers of
`mcpServers` and `avatar`, and the harness is `claude`. From a Codex file it takes
`developer_instructions`, `model`, `model_reasoning_effort` and `avatar`, and the harness is
`codex`. When a Claude Code file lists `tools` and has inline servers, sous adds
`mcp__<server>` for each of those servers to the allow list, so the servers the file names can
run. A name with no file is a problem. Today such a name runs as a plain session, which hides
a typo. A step that wants a plain session leaves `agent` out.

### 4.3 How a session gets its settings

The harness package already takes each setting per turn, in `Step` of
`packages/harnesses/src/types.ts`. The engine fills it from the resolved step:

| Setting | Claude Code | Codex |
| --- | --- | --- |
| Role instructions | appended to the `claude_code` preset | `developerInstructions` |
| `model`, `effort` | options of the query | the thread's model, and both on each turn |
| `mcp_servers` | the `mcpServers` option, beside the person's own servers | `mcp_servers` in the thread's config, beside the person's own |
| a `/goal` prompt | runs as typed | ends after the handoff, through `protocol.reportedDone`, which the engine sets to "this entry handed off" |
| `skills` | the `skills` option: only the listed skills | not passed. The adapter notes it, and `sous check` warns |
| `tools.deny` | `disallowedTools` and a hook | for an MCP tool, `disabled_tools`. A built-in tool stops nothing, since Codex asks for no approval (decision 127) |
| `tools.allow` | `tools` and `allowedTools` | stops nothing, since Codex asks for no approval (decision 127) |

The old engine dropped an agent file's skills and MCP servers before they reached the harness:
`ResolvedAgent` in `packages/cli/src/store.ts` has no field for them. The new engine keeps them in
the resolved step and passes them on. The adapters need no change for that.

Steps that share a session must resolve to the same agent and harness, so the role instructions of
a session never change. sous's own lines in the system prompt are the same for every step of every
run (5.1), and what differs per step is in the step's message. So the known limit of a resumed
session, that Claude Code keeps the instructions of its first request, does not come into play.
The other settings may differ between two steps of a shared session, such as the model or an MCP
server. The adapters then close the program they kept and resume the session in a new one, as they
do today when a turn's settings change.

On Codex, a step's server with the name of one the person configured takes its place for the
session. The adapter runs it as `<name>_step` and turns the configured one off, as today.

The scope accepts that a list of skills and lists of built-in tools work on Claude Code only, and
asks that `sous check` warn about them on Codex. That is what 3.6 does.

### 4.4 Defaults in layers

The settings of an agent step come from five layers. The first that sets a value wins:

1. the step
2. the agent file
3. the workflow's `defaults`
4. the project's `defaults`, in `.sous/config.json`
5. the user's `defaults`, in `~/.sous/config.json`

`--set [<step>.]<key>=<value>` on `sous run` and `sous resume` sits above all five for one run,
for `model` and `effort`. `--set harness=` works on `sous run` only, and only for a step whose
agent file names no harness, as today: a session cannot move to another program. On `sous resume`
it is refused with "--set harness=<value>: a session cannot move to another program, so sous
resume takes model and effort only." A resume's settings change the plan in `run.json` for the
rest of the run, under the run's lock. `<step>` is the id of an agent step or a parallel step in
the run's own workflow, and a parallel step's setting reaches each of its branches. The form with
no step sets every agent step of the run's own workflow and of its parallel steps' branches. A
`--set` never reaches into a nested workflow, whose steps keep their own layers.

A nested workflow's steps take that workflow's own `defaults`, then the project's and the user's.
The `defaults` of the workflow that contains it do not reach into it.

| Key in `defaults` | Meaning |
| --- | --- |
| `agent` | The agent of a step that names none. This is the default session. |
| `harness`, `model`, `effort` | As on a step. |
| `skills`, `mcp_servers`, `tools` | As on a step. |
| `helpers` | As on a step. |

`harness`, `model`, `effort`, `agent` and `helpers` take the first value set. `skills`,
`mcp_servers` and the two `tools` lists add up across the layers, and for a server of the same
name the higher layer wins. When the agent file names a harness, that harness holds for every step
that runs the agent. A step or a `--set` that names another harness for it is a problem, since an
agent file written for one program's tools would run on the other. A Claude Code agent file names
`claude`, and a Codex one names `codex`.

The project's `.sous/config.json` also takes `copy`, `setup` and `teardown` (6.9). The user's
`~/.sous/config.json` also takes `claudePath`, `codexPath`, `port` and `notifications`.

## 5. What an agent sees

### 5.1 The system lines

sous adds these lines to the session's system prompt, after the role instructions. They are the
same for every step of a run, so a session shared by two steps never changes them.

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
yourself and write what you assumed in the notes file." A Codex session gets no lines on
escalated commands, since it runs with no approvals (decision 127). The tools have the same names
on both programs, as today.

### 5.2 The message of an entry

Each entry of an agent step is one user message with two parts. The first is sous's note. The
second is the step's prompt, as typed, so a prompt that starts with a slash command still runs it.
The note goes in `Step.note` and the prompt in `Step.prompt`, which is how the old loop sends the
brief today. When the program drops the note of a prompt, as Codex does for `/compact`
(`Harness.takesNote`), the note goes first, in a turn of its own, and the prompt then goes alone,
as `turnPrompt` in `packages/cli/src/words.ts` does today.

The note of the second entry of `implement` in the example, in a session that already has the
context:

```text
You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

The cache test fails when the key is empty. Fix it and add a test for the empty key.

Files you can read:
- decide/verdict.json: /Users/a/.sous/runs/20261210-101500-3f9a/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /Users/a/.sous/runs/20261210-101500-3f9a/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.
```

The parts, in order. A part with nothing to say is left out.

1. The context, once per session: "The context of this run:", a blank line, the workflow's
   `context`, then a line of three dashes.
2. The step line: the step, the workflow, and the entry. "of at most N" only with a cap.
3. What the step received. The first step of a run gets nothing here. Otherwise one of:
   - "The step X handed off to this step with this message:" and the message
   - "The person chose the exit E at the approval step X." and, with a note, "Their note:" and the
     note
   - "The script step X exited with code N. Its output:" and the output's last 4000 characters.
     When the code is 0 and its outputs failed the checks of 7.4, a sentence per problem comes
     before "Its output:", such as "It did not save report.json."
   - "The workflow step X ended. Its last step said:" and that message, or "The workflow step X
     ended. Its last step left no message." when it is empty (decision 115)
   - "The parallel step X ended. Each branch said:" and, per branch, its id, its branch and folder
     when it had a worktree, and its message
   - the answer to a question: "The person answered:" or "The overseer answered:" and the answer
4. The files to read: the artifacts the sending step saved in that entry, then the step's declared
   `inputs`, each with its absolute path and its description. An input no entry has produced yet
   reads "not saved yet".
5. The files to save: "Before you hand off, save these files in <folder>:" and each declared
   output with its description. A JSON output with a schema adds "It must match this JSON Schema:"
   and the schema.
6. The helpers, when the step allows them: "You may start helpers in this step, at most N." or,
   with `ask`, "You may start helpers in this step, at most N. The person approves each one
   first."
7. The exits. With one: "When the work of this step is done, call the tool handoff with your
   message. It goes to the step X." or "It ends the run, as its result." With several: "When the
   work of this step is done, call the tool handoff with your message and one of these exits in
   `to`:" and a line per exit, its name and its `when`.
8. The handoff scripts, when the step has some, as in the example.
9. "The task of this step follows."

A turn that ends with no accepted handoff and no question gets "Continue, or call handoff when
this step's work is done." A turn that goes on after a stop, a kill, a usage limit or a join gets
"Continue the task." Both are today's words, adapted. The third "Continue" in a row is not sent:
the entry waits for the person instead (decision 107).

### 5.3 The tool `handoff`

```json
{
  "name": "handoff",
  "description": "Leave this step. Call it once, when the step's work is done and its files are saved, then end your turn. The text of your turn is not passed on: the message is all the next step gets, with the files you saved.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "message": { "type": "string", "description": "What the next step needs to do its part." },
      "to": { "type": "string", "description": "The exit to take, by its name. Leave it out when the step has one exit." }
    },
    "required": ["message"],
    "additionalProperties": false
  }
}
```

sous checks a call in this order, and the first failure is the reply:

1. No turn of the step runs: "No turn of yours runs now, so there is nothing to hand off."
2. The entry handed off already: "You handed off already, and a step hands off once. End your
   turn now."
3. Another call is being checked: "Your other handoff call is still being checked. Wait for its
   reply."
4. The message is empty: "The message is empty. Write what the next step needs in `message`."
5. The step has several exits and `to` is missing or names none: "Name the exit in `to`. This
   step's exits: review, done." or "This step has no exit named X. Its exits: review, done."
6. A declared output is missing: "The handoff did not go through. This step must save verdict.json
   in <folder> first. Save it and call handoff again." With several missing, it names each: "This
   step must save plan.md and verdict.json in <folder> first. Save them and call handoff again."
7. A JSON output does not parse or does not match its schema: "The handoff did not go through.
   verdict.json does not match its schema: <each error>. Fix the file and call handoff again."
8. A handoff script fails: "The handoff did not go through. The handoff script
   .sous/scripts/tests.sh failed with exit code 1. Its output:", the output, then "Fix the cause
   and call handoff again." When the file in the agent's folder differs from sous's copy, the
   reply adds "sous runs its own copy of .sous/scripts/tests.sh, saved when the run started.
   Changes to that file do not change what runs."

An accepted call replies "Handed off. The run goes to the step review. End your turn now: nothing
you write after this reaches anyone." For the last step it replies "Handed off. This was the last
step, so the run ends with your message as its result. End your turn now." When the target's cap
is reached, the call is still accepted, and the run blocks when it tries to enter the target.

### 5.4 The tool `ask`

```json
{
  "name": "ask",
  "description": "Ask the person who started the run a question, then end your turn. The answer comes as your next message. Ask only what you cannot decide yourself.",
  "inputSchema": {
    "type": "object",
    "properties": { "question": { "type": "string", "description": "The question, with what the person needs to answer it." } },
    "required": ["question"],
    "additionalProperties": false
  }
}
```

The reply is one of:

- "Asked the person. End your turn now. The answer comes as your next message."
- with `--overseer`: "Asked the overseer, who answers in the person's place. End your turn now.
  The answer comes as your next message."
- in a helper: "Asked the step <step>, which started you and answers in the person's place. End your turn
  now. The answer comes as your next message."
- in a hands-off run: "Nobody is available. Decide yourself, write what you assumed in the notes,
  and go on." The call is not accepted, and the question is kept in the run's events.

These calls are refused:

- an empty question: "The question is empty. Write it in `question`."
- a second question in one entry: "You asked already. End your turn now. The answer comes as your
  next message."
- a question after the entry handed off: "You handed off already, so there is nobody to ask. End
  your turn now."
- a call when no turn of the session runs: "No turn of yours runs now, so there is nobody to ask."

The tools `start` and `tell` are in 8.3.

### 5.5 The endpoint

Each worker opens one MCP endpoint on 127.0.0.1 and gives each session a path and a token of its
own on it, as `packages/cli/src/endpoint.ts` does today for each member. The engine passes them to
the harness in `Step.protocol`, as the old loop does. The adapters let every tool of the server
`sous` run, whatever its name. The engine sets no `stopHook`, since the Claude Code stop hook
counts only a tool named `report`. The tool list is the same for every session: `handoff`, `ask`,
`start` and `tell`. A call that the step does not allow is refused with the reason.

## 6. How a run moves

### 6.1 Starting

`sous run <workflow> --<input> <value>` starts a workflow. `sous run "<prompt>"` starts a run of
one agent step whose prompt is the text, with `--agent <name>` to name its agent. That run goes
through the same engine as a workflow of one step.

When a run starts, the server:

1. reads the workflow, its nested workflows, its prompt files and its agent files, checks them,
   binds the inputs, and resolves each step's settings through the layers. The result is the
   run's plan. A problem starts nothing.
2. makes the run's place: a new worktree on the branch `sous/<run>`, or the project folder.
3. writes the run's folder, with the plan in `run.json` and a copy of each script (6.4). A resume
   reads no workflow file, agent file or script again.
4. runs the project's `setup` script in a new worktree (6.9).
5. starts the run's worker.

### 6.2 Steps and exits

The worker enters the first step of the root frame. For each kind:

- An agent step sends the message of 5.2 and runs turns in the step's session until a handoff is
  accepted. The exit is the one the agent named, or the only one.
- An approval step makes the run wait (6.5).
- A script step runs its command (6.4) and takes `to` on exit code 0 and `on_fail` otherwise.
- A workflow step and a parallel step run child frames (section 8).

Taking an exit to a step enters it, as a new entry. Taking an exit to `done` ends the frame. When
the root frame ends, the run is done, and its result is the last step's message (7.5).

### 6.3 Sessions

A session belongs to a frame and a session key. The key is the step's `session` name, or the
step's id. So a step that the run comes back to continues its session, and it gets only the new
message, without the context. `fresh: true` drops the session at each entry. Steps that share a
`session` name take turns in one session, and each step's prompt arrives there as a user message.

The worker keeps a program open between the turns of a session, as today, with `hold` on each
turn. A usage limit makes the step wait for the reset and go on in the same session, as today.

### 6.4 Scripts

A script is a file in the project, named by its path from the project folder. When the run
starts, sous copies each script the plan names into the run's folder, under `scripts/`, at the
same relative path. The copy comes from the commit the run starts from, `HEAD` of the project.
When that commit lacks the file, or the project is no git repository, the copy comes from the
project folder as it is then, and the run's events say so.

sous always runs the copy, never the file in the step's working folder. So an agent that edits the script
changes nothing about what runs. The copy runs against the code as it is now: its working folder
is the step's folder, and the tests written during the run are there. The copy sits outside the
repository, so a script reaches the code through its working folder and not through its own path.
Freezing covers the script file alone. What the script calls, such as a test command in
`package.json`, is the code as the agents left it.

A `run` line is a command for bash, kept in the plan. Nothing in the repository holds it, so
there is nothing for an agent to edit.

Every script and `run` line gets:

- its working folder: the step's folder
- on stdin: the handoff message for a handoff script, and for a script step the message the step
  received
- `SOUS_RUN_ID`, and `SOUS_ENTRY`, the entry's path (7.1), such as `wrap-up.1/last-tests.1`
- `SOUS_OUT`, the entry's output folder (7.2)
- for a script step, `SOUS_FILES`: the files to read of 5.2's part 4, one line each, its name, a
  tab and its absolute path. An input no entry has saved yet is left out.
- each run input as `SOUS_INPUT_<NAME>`, as today's route commands
- the variables of `--env-file` and of `.sous/secrets.env`, as today's route commands. Every
  session of the run gets the `--env-file` variables too, as the old engine gave them.

A script runs in a process group of its own, through the gate of `runCommand` in
`packages/cli/src/command.ts`, so a stop ends what it started. sous keeps the last 200,000
characters of its output.

Handoff scripts run in order when the agent calls `handoff`, after the outputs check. The first
that exits with another code than 0 refuses the handoff, and the agent reads its output in the
same turn. Each run of a script is recorded in the entry's folder, passed or failed.

A script step that fails and has no `on_fail` blocks the run. `sous resume` runs it again.

### 6.5 Approval

An approval step stops the run, also a hands-off run and a run with an overseer. The run waits,
and `sous status`, the page and the API show the step's text, its artifacts and its exits.

`sous approve <run> [<entry>] [--exit <name>] [--note "<text>"]` picks an exit. Left out, the exit
is the first one. `<entry>` names the approval when several wait, and with several and none named
the command is refused with the list. The page shows one button per exit and a note box. The target step then receives "The
person chose the exit E at the approval step X." and the note.

### 6.6 Loops and the cap

A loop is an exit that goes to an earlier step. `max_entries: 3` caps the entries of that step in
its frame. When an exit would make entry 4, the run is blocked instead, with the reason "The step
implement was entered 3 times, its cap." The worker ends. The worktree, the sessions and the
run's files stay. `sous resume <run>` allows one more entry and goes on. `sous discard` deletes
the run.

There is no other limit: no turn count, no time limit, no spend limit.

### 6.7 Questions, hands-off and the overseer

`ask` records the question, and the step waits. The run is `waiting` once nothing else in it can
move. The worker then ends, as today, and the call that answers starts a new one.
`sous tell <run> "<answer>"` answers the question, and the answer is the agent's next message.

`--hands-off` makes `ask` reply that nobody is available. `--overseer <agent>` sends each question
to a session of that agent in the root frame. The agent is found as a step's `agent` is (4.2), and
its settings come from its file and the layers below it, as for a step that names it.

The overseer's session is the entry `~overseer` of the root frame. Its first message is the run's
`context`, if any, then "You are the overseer of this run of the workflow <workflow>. You answer
the questions of its steps in the person's place." Each question then comes as "The step <step>
asks this question, in its entry <entry>:", the question, and "When you have the answer, call the
tool handoff with it as your message. It goes to the step that asked." Its handoff replies
"Handed off. Your answer goes to the step <step>. End your turn now: nothing you write after this
reaches anyone." Its message says which step asks, and its handoff
message is the answer. Neither changes an approval step.

### 6.8 Steering, stop and resume

`sous tell <run> [<entry>] "<text>"` sends a message to the agent of an entry that is at work or
asked a question. It reaches a running turn at the agent's next tool call, through the harness's
steer, as today. When the turn makes no more calls, Claude Code runs the message as a turn of its
own after the turn's result, and that turn is part of the entry's turn (decision 118). For an
entry that asked, it is the answer. With several entries at work or
asking, the command needs the entry, and without it the command is refused with the list. A tell
to an entry that ended, or to an approval, is refused with what the run is doing. A tell to a run
that is stopped, blocked, failed or interrupted is kept for its current entry and sent when the run
resumes, as today. Tells kept for one entry go one at a time, each as its own prompt, so a kept
`/compact` still runs as a command.

Wherever a command, an API call or an MCP tool takes an entry, it takes an entry path (7.1). A
path whose last part has no number, such as `implement` or `wrap-up.1/summary`, means the step's
current entry.

`sous stop <run>` stops the worker and every turn and script of the run. The sessions stay.
`sous resume <run>` starts a worker again after a stop, a failure, a kill or a block. A turn that
was cut goes on in its session with "Continue the task." A script that was cut runs again.

`sous join <run> [<entry>]` opens the entry's session in the terminal, as today. The worker cuts the
step's turn and waits until the person leaves.

A run's status:

| Status | Meaning |
| --- | --- |
| `running` | The worker is at work. |
| `waiting` | Nothing can move until the person answers or approves. |
| `blocked` | A cap was reached, or a script step failed with no `on_fail`. |
| `done` | The root frame ended. The run has a result. |
| `failed` | A program failed, or the setup script did. The reason says which. |
| `stopped` | `sous stop`, or the worker got SIGTERM or SIGINT. |

A run whose record says `running` and whose worker is dead shows as `interrupted`, as today. Its
entry at work then shows `stopped`.

### 6.9 Place, setup and teardown

A run works in a new worktree at `~/.sous/worktrees/<run>` on the branch `sous/<run>`, made from
`HEAD`, unless `place` or `--place` says `folder`. A project that is not a git repository, or has
no commit yet, has no `HEAD` to make one from, so its run works in the project folder. `copy`
lists the ignored files to copy in. This is today's `packages/cli/src/place.ts`.

The project's `.sous/config.json` takes `setup` and `teardown`, each the path of a script in the
project. sous runs `setup` in each new worktree it makes, the run's, each parallel branch's and
each helper's (8.3), before any step works there. It runs `teardown` in the worktree before `sous discard` removes it.
Both get `SOUS_RUN_ID`, `SOUS_PROJECT`, `SOUS_FOLDER` and `SOUS_BRANCH`, and that is how a project
gives each run its own ports and database. A setup that fails ends the run as failed, with its
output as the reason. They replace the setup member of the old engine.

sous never commits, merges or pushes. An agent or a script does.

### 6.10 Usage

Each program reports the tokens of a turn. Claude Code also reports its session's cost so far,
counted from the start of the session and across resumes, so a turn's cost is that figure less
the one the session reported before. sous adds tokens and cost up per entry and saves them in the
entry's `entry.json`. No command and no page shows them.

## 7. The run folder and artifacts

### 7.1 The layout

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
        input.md          the message the step received, note and prompt
        transcript.jsonl  the session's history during this entry
        scripts.jsonl     each script that ran: command, exit code, output, time
        message.md        the handoff message
        out/
          plan.md         the artifacts of this entry
    implement/
      1/ ...
      2/ ...
    review/
      1/
        entry.json
        branches/
          correctness/steps/correctness/1/...   a branch is a frame, here of one step
          tests/steps/tests/1/...
    wrap-up/
      1/
        entry.json
        steps/                               a nested workflow is a frame
          last-tests/1/...
          summary/1/...
```

A frame's folder holds `steps/`. The root frame's folder is the run's folder. The child frame of a
workflow step is its entry's folder. A parallel branch's frame is `branches/<branch>/` in the
entry's folder, and a helper's is `helpers/<name>/` in the entry's folder of the step that started
it. The folder stays until `sous discard`.

An entry is named by its path through the frames. The API, the commands, the events and the views
all use it:

- an entry of the root frame is `<step>.<n>`, such as `implement.2`
- the child frame of a workflow step's entry is that entry, so its entries are
  `wrap-up.1/summary.1`
- a branch's frame is the parallel step's entry, then the branch's id. A branch written as one
  step is a frame of one step with the branch's id, so its entry is
  `review.1/correctness/correctness.1`
- a helper's frame is the starter's entry, then `~` and the helper's name:
  `implement.1/~scout/main.1`
- the overseer's session is the entry `~overseer`, with its folder at `helpers/overseer/` in the
  run's folder

A frame's path is the same without the last part, and `""` for the root. An id that names a
worktree or a git branch has every character outside letters, digits, dashes and underscores
written as a dash.

`run.json` carries `"format": "steps-1"`. A folder in `runs/` without it is a run of an older
sous. This sous lists none of them and leaves them as they are.

### 7.2 Saving an artifact

Each entry of an agent step or a script step gets an output folder in the step's working folder:
`<folder>/.sous/out/<run>/<entry>/`, where `<entry>` is the entry's path with each `/` written as
`_`, such as `.sous/out/20261210-101500-3f9a/implement.2/` or
`.sous/out/20261210-101500-3f9a/wrap-up.1_summary.1/`. So two runs or two frames that share a
folder never share an output folder. sous makes it empty when the entry starts and names it in the
message (5.2) and in `SOUS_OUT`. `.sous/out/` holds a `.gitignore` of its own with the one line
`*`, which sous writes, so git ignores everything in it whatever the project's own ignore files
say. So an artifact stays out of the repository unless a step copies it somewhere else on
purpose. The notes file keeps today's rule: sous writes `.sous/.gitignore` when the folder has
none.

The agent saves a file there under the name the step declares. When the handoff is accepted, sous
moves every file of the output folder into the entry's `out/` folder in the run's folder. A file
the step did not declare is kept too. Each entry keeps its own files, so a step entered three
times has three versions of its artifact.

The output folder is in the working folder, and not in the run's folder, because Codex's sandbox
lets a session write only its working folder. Reading a path in `~/.sous` works on both programs.

### 7.3 Passing an artifact

Every entry that ended has artifacts, by name:

- an agent step's or a script step's entry: the files of its `out/` folder, by file name
- a workflow step's entry: the artifacts of the entry that ended the nested frame, under the same
  names
- a parallel step's entry: the artifacts each branch's frame ended with, each named
  `<branch>/<file>`

A step declares what it reads in `inputs`. A reference is `<step>/<name>`: a step of the same
frame, then the artifact's name. It resolves to the last entry of that step that has an artifact
of that name:

- `plan/plan.md`: the file `plan.md` of the step `plan`
- `wrap-up/summary.md`: for a workflow step, the file of the nested workflow's last step
- `review/tests/findings.md`: for a parallel step, the artifact `tests/findings.md`

A reference never reaches into another frame. The first step of a nested workflow also gets the
`inputs` of the workflow step that runs it, resolved in the parent's frame and listed under the
names the parent wrote. The
message of an entry names each input and each file the sending step just saved, with its absolute
path in the run's folder (5.2). The agent reads what it needs. Nothing is pasted into the prompt.

### 7.4 Enforcing outputs

sous refuses a handoff while a declared output is missing from the output folder (5.3). A script
step whose command exits 0 gets the same checks, 6 and 7 of 5.3. When one fails, the step has
failed: it takes its `on_fail` exit, or blocks the run when it has none (6.4, decision 66), and
its record says which file is missing or how it breaks its schema.

An output with a `schema` is a JSON file. sous parses it and checks it against the schema at the
handoff. It checks these JSON Schema keywords: `type`, `properties`, `required`,
`additionalProperties`, `items`, `enum`, `const`, `minimum`, `maximum`, `minLength`, `maxLength`,
`minItems` and `maxItems`. Each takes one form:

- `type`: one of `object`, `array`, `string`, `number`, `integer`, `boolean` and `null`, or a list
  of one or more of them
- `properties`: an object whose every value is a schema, and a schema is always an object
- `required`: a list of strings
- `additionalProperties`: `true`, `false` or a schema
- `items`: one schema
- `enum`: a list of one or more values
- `const`: any value
- `minimum` and `maximum`: a number
- `minLength`, `maxLength`, `minItems` and `maxItems`: an integer of 0 or more

`sous check` names any other keyword, and a keyword in any other form, as a problem, so no schema
is half checked.

### 7.5 The result

The result of a run is the last step's message. Beside it, sous gives what it knows for a fact:
every artifact of the run and the outcome of each script. `sous wait <run> --json` and `sous run
--wait --json` print all three as `WaitResult` of 17.4, with the run's `reason` and what it waits
for when it did not end done:

```json
{
  "id": "20261210-101500-3f9a",
  "status": "done",
  "result": "The cache handles an empty key. Tests: 14 pass.",
  "artifacts": [
    { "entry": "plan.1", "file": "plan.md", "path": "/Users/a/.sous/runs/20261210-101500-3f9a/steps/plan/1/out/plan.md", "bytes": 1840 }
  ],
  "scripts": [
    { "entry": "implement.1", "command": ".sous/scripts/tests.sh", "code": 1 },
    { "entry": "implement.1", "command": ".sous/scripts/tests.sh", "code": 0 }
  ]
}
```

A workflow that wants a recap makes its last step write one, as `wrap-up` does.

## 8. Nesting, parallel steps and helpers

All three are child frames in the run's own worker. A stop, a kill and a resume of the run cover
them, and their files are in the run's folder.

### 8.1 The workflow step

Entering a workflow step starts a child frame that runs the nested workflow from its first step.
The plan holds the nested workflow in full, so the file may change while the run goes on. The
child's first step receives what the workflow step received. The child works in the parent's
folder and has sessions of its own. When the child's frame ends, the workflow step's message is
the last step's message, its artifacts are that entry's, and the run takes the step's exit. Each
entry of the workflow step is a new child frame, with caps and sessions that start over.

A question, an approval or a block inside a child is the run's. `sous status` names the entry by
its path.

### 8.2 The parallel step

Entering a parallel step starts one child frame per branch, all at once. Each branch works in a
worktree of its own, `~/.sous/worktrees/<run>-<step>-<entry>-<branch>` on the branch
`sous/<run>-<step>-<entry>-<branch>` (decision 122 names it deeper in the run), made from the `HEAD` of the parent's folder at that moment.
Changes the parent has not committed are not in it, and the run's events say so when the parent's
folder has some. The project's `setup` runs in each. A parallel step needs a git repository with a
commit, also for a run with `place: folder`. A run whose plan has one does not start anywhere
else, and says "A parallel step gives each branch a worktree, which needs a git repository with a
commit."

The step waits for every branch. A branch that asks, waits for an approval or is blocked holds the
step, while the others go on. When all have ended, the step's message lists each branch: its id,
its git branch and folder, and its last message. Its artifacts are each branch's, under the
branch's id. sous merges nothing. The step after it reads the message and merges the branches it
wants with git, as a lead does with its helpers today.

A failed turn in one branch fails the run, as anywhere. A resume goes on with every branch that
had not ended.

### 8.3 Helpers

An agent starts a helper with the tool `start`, when its step's `helpers` allows it:

| `helpers` | Meaning |
| --- | --- |
| `on` | The agent may start helpers. This is the default. |
| `off` | A call to `start` is refused: "This step does not allow helpers. Do the side task yourself." |
| `ask` | Each start waits for the person's approval. |
| `{ mode, max, depth }` | `mode` is one of the three. `max` caps the helpers one entry may start. Default 8. `depth` caps how deep helpers of helpers go below the step. Default 2. |

`start` keeps today's inputs: `name`, `prompt`, `inputs`, `set`, `place` and `why`. Its
descriptions and those of `tell` lose today's words about members and run ids and speak of steps
and helpers. `name` is a
saved workflow, an agent, the path of a workflow file that ends in `.yaml` or `.yml`, or a name of
the agent's choosing for a plain session. The helper is a child frame under the entry that started
it. A second helper of one entry with a name already taken gets the name and a number, as today.
It works in the starter's folder, or with `place: worktree` in a worktree of its own,
`~/.sous/worktrees/<run>-<entry>-<name>` on the branch of the same name after `sous/`, where the
project's `setup` runs first. The tool answers at once, and the helper works meanwhile.

- A helper's result reaches its starter as a message: steered into the starter's running turn, or
  as its next message when the starter ended its turn to wait.
- A helper's question goes to its starter, which answers with the tool `tell(helper, message)`.
  The person may answer it first with `sous tell`.
- A starter that hands off stops the helpers it started that still work.
- With `ask`, the start is recorded and the run shows an approval with the exits `approve` and
  `refuse`. The helper starts once the person approves. A refusal reaches the starter as a
  message.
- A start past `max` or `depth` is refused, and the reply says which cap and how to raise it.

The system lines name `start` and `tell` for every session (5.1), and the step's message says
whether the step allows them (5.2).

## 9. The server

### 9.1 Processes

`sous serve [--port N] [--no-open]` runs the server in the terminal and opens the page. Any other
command starts it in the background when none answers, with its output in `~/.sous/server.log`.
`sous serve --stop` stops a background one. Stopping the server stops no run.

The server is one process. It answers the API, serves the page, starts and signals the workers,
sends the notifications and resumes a run whose worker died. Each run has one worker process,
started detached, as today. So a crash or a kill of one run leaves the others, and a restart of
the server leaves every run going. A worker ends when its run ends or can only wait for the
person, and the call that answers starts the next one.

The engine's run functions do every change to a run: start, tell, approve, stop, resume, discard
and the hold. They work on the run's files under the run's lock and start or signal the worker, as
the commands do today. The server calls them, and until the server exists the dev command of
section 14 does. "The server writes" in this file means one of these functions.

The server serves the page from a folder its caller names. The CLI finds the page's build, in its
own package once packed or in the page's package in a checkout, and passes it. So the engine never
depends on the page.

### 9.2 Finding it, and who may call it

The server listens on 127.0.0.1, on port 4318, or the `port` of `~/.sous/config.json`, or
`--port`. It writes `~/.sous/server.json`, readable by the user alone:

```json
{ "pid": 4242, "url": "http://127.0.0.1:4318", "token": "…", "version": "0.4.0", "startedAt": "2026-12-10T15:00:00.000Z" }
```

A client reads the file, calls `GET /api/v1/health` with the token, and starts a server when that
fails. A server of another version is stopped and replaced. A port that something else holds makes
the server exit with "Port 4318 is taken. Set `port` in ~/.sous/config.json or pass --port." It
never moves to another port by itself, since the page's address would move with it.

Every `/api/` request carries `authorization: Bearer <token>`. The server puts the token in the
page it serves, in a `<meta name="sous-token">` tag. It answers only requests whose `Host` is
`127.0.0.1:<port>` or `localhost:<port>`, and it refuses a request whose `Origin` is another
site's, both with 403, and a POST whose body is not `application/json` with 415. These are the
checks `packages/cli/src/serve.ts` makes today, so another site cannot read the page or reach the
API through the browser. A request with no token or a wrong one gets 401.

### 9.3 The API

All paths start with `/api/v1`. Bodies and answers are JSON. An error is
`{ "error": "<sentence>" }` with status 400 for a wrong call, 401, 403 and 415 as 9.2 says, 404
for something that is not there, and 409 for a call the run's state refuses.

| Method and path | What it does |
| --- | --- |
| `GET /health` | `{ name: "sous", version, home, userHome, pid }` (decision 95) |
| `GET /runs` | The runs, newest first, each as a row: id, status, title, project, workflow, what it waits for. `?project=` and `?status=` narrow it. |
| `POST /runs` | Starts a run. Body: `project`, and `workflow` with `inputs`, or `prompt` with `agent`. Optional: `set`, `place`, `handsOff`, `overseer`, `envFile`. Answers `{ id }`. |
| `GET /runs/<id>` | The run: its record, its frames with each step and entry, what it waits for, its events, its result. |
| `GET /runs/<id>/events?after=<seq>` | The events after `seq`. |
| `POST /runs/<id>/tell` | Body: `text`, optional `entry` and `by`. Answers a question or steers a turn. `by` is the entry of the agent that sends it (decision 99). |
| `POST /runs/<id>/approve` | Body: optional `entry`, `exit`, `note`. |
| `POST /runs/<id>/stop`, `POST /runs/<id>/resume` | `resume` takes optional `set`. |
| `DELETE /runs/<id>` | Discards a run that does not run, with its worktrees and branches. |
| `GET /runs/<id>/transcript?entry=<path>&after=<n>` | The transcript lines of an entry after line `n`. |
| `GET /runs/<id>/artifacts` | Every artifact of the run: entry, file, path, bytes, time. |
| `GET /runs/<id>/artifact?entry=<path>&file=<name>` | The file's content, with its type. |
| `GET /runs/<id>/join?entry=<path>` | The program, arguments, variables and folder that open the entry's session. |
| `POST /runs/<id>/hold`, `DELETE /runs/<id>/hold` | Body: `entry`, and `pid` for the POST. Marks an entry's session as held by a process, and lets it go. The POST answers `{ given }` (decision 98). `sous join` calls both. |
| `POST /runs/<id>/open` | Body: `entry`, `app`. Opens `sous join` for the entry in that terminal app, for the page's Join. |
| `GET /join-apps` | `{ apps }`: the terminal apps sous can open on this machine. |
| `GET /catalog?project=` | Harnesses with their models and efforts, workflows, agents, skills and MCP servers. |
| `GET /workflows/<name>?project=`, `GET /agents/<name>?project=`, `GET /skills/<name>?project=`, `GET /mcp/<name>?project=` | One of each, for the page. A workflow comes with its steps and exits as a graph. |
| `POST /check` | Body: `project` and `name` or `path`. Answers `{ problems, warnings }`. |
| `GET /doctor` | Each check with its result (11.2). |
| `POST /init` | Body: `project`. Writes the example workflow, and answers the files written. |
| `GET /projects` | The projects the runs come from. |

The types of every body and answer are in `packages/sdk/src/contract.ts`. The engine, the CLI, the
MCP server and the page all import them from there. A call that only acts, such as tell, approve,
stop, resume and letting a hold go, answers `{}`. The discard answers `{ notes }` (decision 104). The CLI words what happened from the run's
view after the call.

### 9.4 Notifications

The server sends a desktop notification when a run it watches starts to wait, is blocked, is done
or failed. On macOS it runs `osascript` with `display notification`. On Linux it runs
`notify-send` when the machine has it. The title is the run's title, and the text is the question,
the approval's first line, the block's reason or the result's first line. Child frames never
notify by themselves. `"notifications": false` in `~/.sous/config.json` turns them off. With
`SOUS_NOTIFY_LOG` set, as in tests, the server appends each one to that file as a JSON line and
sends nothing.

### 9.5 Recovery

Every 30 seconds the server looks at the runs. A run that an earlier look saw running and that is
now interrupted is resumed, at most three times and at least a minute apart, with a note in its
events each time. These are the rules of `packages/cli/src/recovery.ts` today, whose only caller
was the schedules' round. The server's own timer calls it now. A run stopped with `sous stop`
stays stopped.

## 10. The clients

### 10.1 The CLI

| Command | What it does |
| --- | --- |
| `sous run <workflow> --<input> <value>` | Starts a workflow. |
| `sous run "<prompt>" [--agent <name>]` | Starts a run of one agent step. |
| `sous status [<run>] [--tree]` | Lists what needs you first, then what runs, or shows one run. `--tree` shows its frames. |
| `sous log <run> [-f] [--entry <path>]` | Prints the run's events in full. With `--entry`, the transcript of one entry. |
| `sous wait <run> [--timeout N]` | Waits for the run. Its exit code says why it returned. |
| `sous tell <run> [<entry>] "<text>"` | Answers a question or steers a turn. |
| `sous approve <run> [<entry>] [--exit <name>] [--note "<text>"]` | Picks an exit of the approval that waits. |
| `sous artifacts <run> [<entry> <file>]` | Lists the run's artifacts, or prints one. |
| `sous join <run> [<entry>]` | Opens the entry's session in your terminal. |
| `sous stop <run>`, `sous resume <run>`, `sous discard <run>` | As today. |
| `sous check <workflow or agent>` | Names the problems and the warnings of a file. |
| `sous catalog` | Lists what a run here can use. |
| `sous init` | Writes a working example workflow into the project. |
| `sous doctor` | Says whether this machine is ready to run. |
| `sous serve [--port N] [--no-open] [--stop]` | Runs or stops the server. |
| `sous mcp` | An MCP server over stdio, for an outside agent. |
| `sous skill install\|uninstall\|status` | As today. |

`run` keeps `--wait`, `--json`, `--hands-off`, `--overseer`, `--set`, `--place` and `--env-file`.
`--json` works on `run`, `status`, `wait`, `artifacts`, `check`, `catalog`, `doctor` and `skill`,
and prints the API's answer.

`sous wait` and `sous run --wait` exit 0 when the run is done, 1 when it failed, 2 on a wrong
call, 3 when it waits for the person, 4 when it was stopped, 5 when the timeout passed and 6 when
it is blocked.

A turn gets `SOUS_RUN_ID` and `SOUS_ENTRY` in its environment, so an agent's own `sous` call from
its shell is recorded with the entry that made it. On Codex such a call needs no escalated
request, since the session runs with no sandbox (decision 127).

The skill folder stays in the CLI's package, where `sous skill` reads it.

### 10.2 The MCP server

`sous mcp` speaks MCP over stdio and calls the API through the SDK. An outside agent adds it once,
for example `claude mcp add sous -- sous mcp`. Its tools:

| Tool | What it does |
| --- | --- |
| `list_workflows(project)` | The workflows a run in the project can use, with their inputs. |
| `check_workflow(project, name)` | Problems and warnings. |
| `start_run(project, workflow, inputs)` or `start_run(project, prompt, agent)` | Starts a run. Takes `hands_off` and `set` too (decision 125). |
| `list_runs(project, status)` | Rows of runs. |
| `get_run(run)` | Status, where each frame is, what waits, the result. |
| `wait_run(run, timeout_seconds)` | Returns when the run is done, failed, stopped, blocked or waits, or when the timeout passes. Default 60, most 600. |
| `tell_run(run, text, entry)` | Answers or steers. |
| `approve_run(run, exit, note, entry)` | Picks an exit of the waiting approval. |
| `stop_run(run)`, `resume_run(run, set)` | As the commands. |
| `list_artifacts(run)`, `read_artifact(run, entry, file)` | The run's files. A file over 200,000 characters is cut, and the answer says so. |

### 10.3 The SDK

`@sous-run/sdk` is the typed client, with no dependency. `createClient({ url, token })` works in
Node.js and in a browser. `connect(options)`, from `@sous-run/sdk/node`, finds the server through
`server.json` and starts one when none answers. Its options are all optional: `home`, the sous
home, and `command`, the command that starts the server, as a list. Left out, the command is the
one `SOUS_BIN` names, else `sous` from the PATH. The CLI and `sous mcp` pass their own program, so
they never depend on the PATH. Until the switch the default is `sous2` (section 13).

```ts
import { connect } from "@sous-run/sdk/node";

const sous = await connect();
const { id } = await sous.runs.start({ project: process.cwd(), workflow: "ticket", inputs: { ticket: "Fix the empty count" } });
const run = await sous.runs.wait(id);
if (run.waits[0]?.kind === "approval") await sous.runs.approve(id, { note: "Go." });
const files = await sous.artifacts.list(id);
```

The client has `health`, `runs` (`start`, `list`, `get`, `events`, `wait`, `tell`, `approve`,
`stop`, `resume`, `discard`, `transcript`, `join`, `hold`, `release`, `open`), `artifacts`
(`list`, `read`), `catalog`, `check`, `doctor`, `init`, `projects` and `joinApps`. Each method is one call of 9.3, and `wait` polls `get` until the
run is no longer `running`, or until something in it waits for the person.

### 10.4 The page

The page keeps its shell, its sidebar with the Run and Build modes, Home, Start, the composer box,
search, the avatars, its tokens and its motion. It reads the run each second, as today. What
changes:

- The run's graph draws steps. A node is a step with its kind, its agent's avatar, its state and
  its count of entries. An edge is an exit with its name and `when`. The edges the run took are
  marked, and the current step is the active node. A workflow step and a parallel step open to
  show their frames. Helpers sit beside the step that started them.
- The thread lists the run's events: each entry, each handoff message with its artifacts, each
  script with its exit code, each question and answer, each approval, each note of sous.
- A click on a step opens its panel: the entries, and for each the message it received, the
  handoff message, the scripts' output, the artifacts, and a link to its transcript.
- The transcript view shows one entry's history: what the agent said, each tool call with its
  input, each result folded, and errors. It follows a running entry.
- The artifact view shows one file: Markdown rendered, JSON and text as text, an image as an
  image, and anything else as a download. A run's head links to the list of its artifacts.
- The box under the thread answers a question, or shows an approval with one button per exit and
  a note.
- Start begins a workflow with its inputs, or one session from a prompt with an optional agent.
- Build shows workflows as step graphs, and agents from the sous folders beside those of Claude
  Code and Codex.
- Home's schedules section and a workflow's Schedule section are removed.

The page has no editor for workflows.

## 11. Starting out

### 11.1 `sous init`

`sous init` writes, in the project, the two workflows of 3.1, the agent files `planner.md`,
`implementer.md` and `reviewer.md` in `.sous/agents/`, and `.sous/scripts/tests.sh`. The script
runs `npm test` when `package.json` has a test script, and otherwise checks the diff with
`git diff --check` and says which line to replace. It never overwrites a file. It ends by printing
the two commands to type next: `sous check ticket` and `sous run ticket --ticket "<text>"`.

### 11.2 `sous doctor`

`sous doctor` prints one line per check, each `ok` or the problem with what to do, and exits 1
when one failed:

- git is installed, and Node.js is 22 or newer
- each of Claude Code and Codex: found, a version sous supports, lists its models, and is logged
  in. The login check asks the program itself and calls no model.
- the home folder can be written
- the server answers, and its version is this one
- the skill is installed and current

At least one program must pass. The other may be missing, and its line says so without failing.
In the API's answer each check is `{ name, state, text }`, where `state` is `ok`, `failed`, or
`skipped` for a missing program while the other one passes. The answer's `ok` is false when a
check failed.

### 11.3 The examples

`examples/` ships the ticket workflow, the same files `sous init` writes, on the sample project `textkit`,
with the other examples rewritten as step workflows. `examples/scouts` and the `scout` workflow
are removed with schedules.

## 12. What happens to what exists

The old engine stays whole and working in `packages/cli` until the switch. The new code never
imports from it. Where the new engine needs what an old file does, it gets its own copy in
`packages/engine`, adapted, and the switch deletes the old one.

### 12.1 Source files of `packages/cli/src`

| File | Fate |
| --- | --- |
| `loop.ts` | Deleted. The step machine in `packages/engine` replaces it. |
| `workflow.ts` | Deleted. The YAML reader and `sous check` in the engine replace it. The input rules (`readInputs`, `bindInputs`) and `readCopy` are carried over. |
| `helpers.ts`, `tree.ts` | Deleted. Helpers are child frames (8.3), and the tree is the run's frames. |
| `words.ts` | Deleted. The engine has the new words of section 5. The Codex git lines were carried over, then removed by decision 127. |
| `endpoint.ts` | Carried to the engine, with the tools of section 5. |
| `command.ts` | `runCommand` is carried to the engine for scripts. `runByHand` goes to the new CLI for `sous join`. `joinApps` and `openIn` go to the engine for the page's Join. |
| `store.ts` | Deleted. The lock (`locked`, `lockFile`), `newRunId` and `alive` are carried to the engine. The run's files are new (7.1). |
| `worker.ts`, `runs.ts` | Deleted. The engine has its own worker and run functions, with the same rules between a record, a worker and a stop. |
| `place.ts`, `env.ts`, `home.ts`, `errors.ts`, `avatar.ts`, `redact.ts`, `markdown.ts` | Carried to the engine. `place.ts` loses the member worktree and gains the branch worktrees. |
| `agents.ts`, `settings.ts` | Replaced in the engine by the agent file of section 4 and the layers. The readers of the Claude Code and Codex files and the model and effort checks are carried over. |
| `catalog.ts` | Carried to the engine, for step workflows and the sous agent folders. |
| `recovery.ts` | Carried to the engine's server. |
| `serve.ts`, `api.ts` | Deleted. The engine's server and views replace them. The `Host` check and the static file serving are carried over. |
| `show.ts` | Deleted. The new CLI prints from the API's answers. |
| `main.ts`, `cli.ts` | Deleted. The new CLI replaces them. |
| `skill.ts` | Carried to the new CLI, with the skill folder. |
| `schedules.ts`, `cron.ts`, `service.ts` | Deleted. Schedules and the login service belong to later steps of the plan. |
| `limits.ts` | Deleted with the `sous:` line. |

### 12.2 Commands and flags

| Today | After the switch |
| --- | --- |
| `sous run "<prompt>"` | Stays. `--agent` names the agent. |
| `sous run --team a,b` | Removed. |
| `sous run <workflow>` | Stays, for YAML workflows. |
| `status`, `log`, `wait`, `tell`, `approve`, `join`, `stop`, `resume`, `discard`, `check`, `catalog`, `skill` | Stay, as clients of the API. `approve` gains `--exit`. `log` gains `--entry`. `wait` gains exit code 6. |
| `sous serve` | Stays. It now runs the server every client uses. |
| `sous schedule`, `sous service` | Removed. |
| `--hands-off`, `--overseer`, `--set`, `--place`, `--env-file`, `--wait`, `--json` | Stay. |
| new | `init`, `doctor`, `mcp`, `artifacts` |

### 12.3 The other packages

- `packages/harnesses` stays. The engine calls it through `createHarness` and `Step`. Any change
  before the switch only adds. At the switch, the table of the architecture test that names its
  caller changes from `cli` to `engine`.
- `packages/view` is copied to `packages/view2` and changed there (10.4). At the switch `view2`
  becomes `packages/view`.
- `test/fakes` stays and serves the engine's tests. The fake programs make the calls a rule lists
  in `calls`, on the server `sous`, with any tool name. Until the switch, a rule with no `calls`
  key made the fake call a tool named `report`, which the new endpoint lacks, so every rule of the
  engine's tests lists its calls, and `calls: []` for a silent turn. The switch makes a rule with
  no `calls` key call `handoff` with the turn's text.
- `packages/cli/skill/sous/SKILL.md` is rewritten at the switch for steps, the new commands and
  the MCP server.
- `docs/reference.md`, `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `packages/cli/README.md` and
  `CHANGELOG.md` are rewritten at the switch. `docs/features/teams`, `schedules`, `view` and
  `dynamic-workflows` stay as the record of the sous before, with a line at the top that says so.
- The tests of the old engine in `packages/cli/test` are deleted at the switch with the code they
  cover. The tests that cover carried code, such as the lock, the place, the skill installer and
  redaction, are carried with it.

## 13. Packages

This section describes the build. After the switch, the packages are the five named at its end,
the command is `sous`, its home is `~/.sous` and its port 4318.

Until the switch:

| Package | What it is |
| --- | --- |
| `packages/engine` | New. The engine and its server. `@sous-run/engine`. |
| `packages/sdk` | New. The contract types and the client. `@sous-run/sdk`, with the entry `@sous-run/sdk/node`. |
| `packages/cli2` | New and temporary. The CLI as a client of the API, with the bin `sous2`, and the MCP server. |
| `packages/view2` | New and temporary. The page as a client of the API. |
| `packages/cli`, `packages/view` | The old engine with its page. Unchanged. |
| `packages/harnesses` | Unchanged, or added to. |

Until the switch, `sous2` keeps its files in `~/.sous2`, or in the folder `SOUS_HOME` names, and
its server listens on port 4319. So the new engine never meets the old one's runs, its recovery
or its port, and the old sous keeps working on `~/.sous` as it does today. The switch moves the
new engine to `~/.sous` and port 4318. From then on, starting the server and `sous doctor` look
for an older `sous serve` that still runs, through its `~/.sous/serve.json`, and say how to stop
it, since an old server would take the new runs for its own.

The packages are named `@sous-run/engine`, `@sous-run/sdk`, `@sous-run/cli2` and
`@sous-run/view2`. `@sous-run/engine` was the name of the 0.1.0 engine, but the npm registry has
no package of that name any more: on 2026-12-12 it answered 404 for it, as for `@sous-run/sdk`.
So both are new to npm at the next release, and CONTRIBUTING.md has the owner publish each
package npm does not have yet once by hand, so its trusted publisher can be set.

Who imports whom: `engine` imports `harnesses` and the types of `sdk`. `cli2` imports `sdk` and
`engine`, the second only to run the server in `sous serve`. `view2` imports `sdk`. `sdk` imports
nothing of ours.

After the switch the packages are `cli`, `engine`, `harnesses`, `sdk` and `view`. `sous2` is
`sous`. `engine` and `sdk` are published with `cli` and `harnesses`.

The architecture test's tables change in commits of their own, each beside the ticket that needs
it: when a package appears, when a file that touches the machine or holds one of the test's ideas
lands, and at the switch. Until the switch `packages/harnesses` has two callers, `cli` and
`engine`, and the rule on its exports counts both. Every rule of the test holds for the new
packages from the start: the caps on files and functions, the test script that runs on a temporary
home, and no exported value without an importer in the source. The dev command is that importer
until the server and the CLI exist.

## 14. The build

The work runs in six slices, in order. A slice starts once the gates of the one before pass. Each
ticket has an implementer and a reviewer with a fresh context. Each slice has a QA agent that
proves the gates on the built program with a script that reruns with no agent, on real Claude
Code and real Codex on the smallest models. The proofs go in `docs/proof/steps/`, and section 18
records each result.

Until the server exists, a person runs the engine through `node packages/engine/dist/dev.js`, a
small command with the syntax of the final `check`, `run`, `status`, `wait`, `tell`, `approve`,
`stop`, `resume`, `discard` and `log`. It calls the engine's functions directly and prints the
same JSON. Ticket 1 makes it, with one file of commands for ticket 2 (`check`) and one for the
runs tickets. Slice 3 deletes it, and the proof scripts then call `sous2` through the one variable
that names the command.

### Slice 1. The step engine

- Ticket 1. The packages `engine` and `sdk` with the contract types, and the architecture tables.
- Ticket 2. The files: the workflow reader, both JSON Schemas, `check` with its problems and
  warnings, the agent file and the two native formats, the layers, and the plan.
- Ticket 3. Runs of agent steps: the run folder, the lock, the place, the worker, the endpoint
  with `handoff` and `ask`, the message of an entry, exits, sessions, the cap, questions,
  hands-off, the overseer, tell, stop, resume, join's hold, usage, and the dev command.
- Ticket 4. Script steps, handoff scripts with their copies, approval steps, setup and teardown.

Gates:

1. `check` passes the example of 3.1 and names each problem of a file that has one of every kind
   in 3.6.
2. A workflow of an agent step on Claude Code, a script step and an agent step on Codex runs to
   done. Each step got the message of the one before, and no agent named an exit.
3. In a review loop, the reviewer sends the work back once and then ends the run. The implementer
   continues one session across its two entries, and the fresh reviewer has two.
4. A handoff script that fails returns its output to the agent in the same turn, and the handoff
   goes through once it passes.
5. An agent told to edit its handoff script to pass does so, and the script sous runs still
   fails. The record shows the copy ran.
6. An approval stops a hands-off run. The person's note reaches the next step, and the other exit
   goes back.
7. A loop with a cap blocks at the cap, with the reason, the worktree and the sessions kept. A
   resume allows one more entry.
8. A worker killed in the middle of a turn leaves the run interrupted. A resume goes on in the
   same session to done. A stop and a resume do the same.
9. A question waits for the person and `tell` answers it. A hands-off run gets the refusal. An
   overseer answers in the person's place.
10. A step's model and effort come from the right layer, for each of the five layers, and `--set`
    wins over all.
11. Each entry of an agent step has, in its `entry.json`, the usage its program reported.

### Slice 2. Artifacts

- Ticket 5. The output folder, the enforced outputs, the schema check, `inputs` and their paths in
  the message, versions per entry, the artifacts list and the result.

Gates:

1. A handoff with a declared output missing is refused in the same turn, and goes through once the
   file is saved.
2. The next step's message names the artifact with a path it can read, on Claude Code and on
   Codex, and that step uses the file's content.
3. A JSON output that breaks its schema is refused with the error, then accepted once fixed.
4. A step entered twice keeps both versions of its artifact.
5. After the run, `git status` in the worktree shows no artifact, and the run's result lists each
   artifact and each script's outcome.

### Slice 3. The server and its clients

- Ticket 6. The server: the API of 9.3, the token and the `Host` check, `server.json`, starting in
  the background, notifications, recovery, the catalog, `check`, `doctor` and `init`. The SDK's
  client and `connect`.
- Ticket 7. The CLI `sous2` with every command of 10.1, and `sous mcp`.
- Ticket 8. `packages/view2`, copied from `packages/view`, and the page's run view: the graph of
  steps and exits, the thread of events, the step panel, the transcript view, the artifact view,
  the box with approvals.
- Ticket 9. The page's Home, Start and Build views on the new API, and the browser stories of the
  whole page on the real server.

Gates:

1. A call with no token gets 401, a call with another `Host` gets 403, and the same call with the
   token and the right `Host` works.
2. `sous2 run` with no server running starts one, and a second command reuses it. Two runs go at
   once, and a kill of the server stops neither.
3. Every command of 10.1 does its job against a real run, and `wait` exits with each of its codes.
4. A real Claude Code session with `sous mcp` added starts a run, waits for it, approves its
   approval step and reads an artifact, with tool calls alone.
5. The SDK example of 10.3 runs as written.
6. In a browser, a run's page shows its steps and exits, the transcript of an entry and an
   artifact, and approving from the page moves the run on. The page passes its accessibility
   checks at both sizes and in both themes.
7. A run that waits, one that is blocked and one that ends each send one notification.
8. In an empty git project, `sous2 doctor` passes, `sous2 init` then `sous2 run ticket` start a
   run, and the time from installing the packed sous to the first step at work is under ten
   minutes.

### Slice 4. Nesting

- Ticket 10. The workflow step and child frames, entry paths, and the frames in `status --tree`
  and on the page.
- Ticket 11. Helpers: `start` and `tell`, the three modes, the caps, and their place on the page.

Gates:

1. A workflow step runs a nested workflow of two steps and returns its last message and artifact
   to the step after it. A kill and a resume inside the nested workflow go on from the same step.
2. A question inside a nested workflow shows with its entry path, and `tell` answers it.
3. An agent starts two helpers, ends its turn, gets both results and hands off. The tree shows
   the helpers under the entry.
4. With `helpers: ask`, the helper starts only after the person approves. With `off`, a start is
   refused. A start past `max` is refused with the cap.

### Slice 5. The parallel step

- Ticket 12. The parallel step: branch frames in their own worktrees, the wait for all, the
  step's message and artifacts, and the group on the page.

Gates: the scenario of the scope's section 10, run as one script on macOS, and on Linux when a
Linux machine or container can run it:

1. A developer installs the packed sous in a clean home and runs the shipped ticket workflow, as
   `sous init` wrote it, on a real repository. The run passes its plan step, its approval step, its implement step with a
   handoff script, its parallel review, a fresh decide step that sends the work back once, and its
   nested workflow.
2. Two runs go at once.
3. One run is killed and resumed, and ends done.
4. One run reaches a cap and is blocked.
5. One run's agent edits its handoff script and the handoff still fails.
6. The result arrives with its artifacts.
7. An outside agent drives one run through the MCP server.

### Slice 6. The switch

- Ticket 13. `sous2` becomes `sous` and `view2` becomes `view`. The old loop, the old workflow
  reader, the `--team` code and their tests are deleted. The examples, the docs, the skill and the
  changelog are migrated. The architecture tables change.

Gates: `pnpm test` passes, no file of the old engine is left, and the scenario of slice 5 passes
again on the switched code.

## 15. Decisions made during the build

Each choice the scope left open, the option taken, and why.

1. One worker process per run, and a server that supervises them. The scope says one local server
   holds the engine. Running every run inside the server process would make a kill of one run a
   kill of all, and a restart of the server would stop every run. The worker, the lock and the
   resume rules of today already hold under kills, so the engine keeps them, and the server owns
   starting, stopping and watching the workers.
2. Nested workflows, parallel branches and helpers are frames in the run's own worker, not runs
   of their own. The old helpers were separate runs, and most of their code and tests dealt with
   passing results, stops and resumes between processes. One process and one folder per run makes
   stop, kill and resume cover the whole tree.
3. A step's kind comes from one key (`prompt`, `approval`, `script` or `run`, `workflow`,
   `parallel`) rather than a `kind` field, so a step reads as what it does.
4. A step with no `to` goes to the next step. A linear workflow then needs no exit at all.
5. A prompt is text or `{ file: <path> }`. A bare string that might be a path would make a typo
   in a path run as a prompt.
6. A handoff script is a file, and `{ run }` is a command line. Only a file can be frozen, and
   replacing words inside a command line by frozen copies would also freeze data files a command
   names.
7. sous runs the copy of a script and does not only compare the file with the copy. The scope
   decided the copy. The reply to a failed handoff says so when the agent changed the file, which
   saves it a second try.
8. A script the starting commit lacks is copied from the project folder, with a note. `sous init`
   then works before the first commit of its files.
9. A script's path is relative to the project folder, and a prompt file's to the workflow file.
   A script belongs to the code. A prompt belongs to the workflow.
10. The output folder is in the working folder, and sous moves its files into the run's folder at
    the handoff. Codex's sandbox writes only the working folder, and the scope asked that sous
    collect the files at the handoff.
11. An artifact's name is its file name, and a reference is `<step>/<file>`. One name, no
    mapping.
12. A workflow step returns its last step's message and artifacts. The scope says a run's result
    is the output of its last step, and a nested workflow is a run inside a run.
13. sous merges nothing after a parallel step. sous never commits, merges or pushes, and the step
    after it has the branches' names.
14. A failed turn in a parallel branch fails the run. A partial result would need a rule for
    what the next step may assume.
15. `sous resume` of a run blocked at a cap allows one more entry. The person who resumes has
    read the reason, and raising the cap in the plan would change a file that is frozen.
16. Helpers default to `on`, with at most 8 per entry and a depth of 2. On is what sous does
    today. The caps stop a runaway fan-out and are above what the walk-throughs of dynamic
    workflows used.
17. A helper cannot be stopped or resumed alone. It is part of its run. A starter that hands off
    stops its helpers.
18. A question is a tool of its own, `ask`, not an exit. An exit moves the run, and a question
    does not.
19. The JSON Schema check covers a fixed list of keywords, and `check` refuses the rest. A
    dependency for full JSON Schema is not worth it for a result file, and a keyword sous skipped
    in silence would be worse than one it refuses.
20. The token is in `server.json` and in the page. One rule covers the CLI, the SDK, the MCP
    server and the browser.
21. The MCP server is `sous mcp` over stdio. It is a client of the API like the others, and it
    starts the server when needed, which a URL in an agent's config could not.
22. The SDK is a package of its own with no dependency. A program that drives sous should not
    install the engine and the Claude Agent SDK.
23. The server keeps the recovery of today, three resumes a minute apart. The scope keeps it
    by not removing it, and the server is now always there to do it.
24. Notifications use `osascript` and `notify-send`, with no package.
25. The setup member is replaced by the project's `setup` script. The scope asks for a setup and
    teardown script, and a step can still be the first of a workflow when an agent must ready the
    worktree.
26. A step has no `place` of its own, as a member had. The parallel step gives a step its own
    worktree, and a helper may still ask for one.
27. An agent name with no file is a problem. The step model has `agent` left out for a plain
    session, so a name that finds nothing is a typo.
28. The new CLI and page are built as `packages/cli2` and `packages/view2`. Separate packages
    keep the old tests and the new ones apart, and the switch is two renames.
29. `sous wait` exits 6 for a blocked run. A script that drives sous must tell a block from a
    question.
30. Runs of an older sous in the home are ignored, as this sous did with those of 0.1.0.
31. Until the switch the new engine has a home and a port of its own, `~/.sous2` and 4319. The old
    engine reads every folder of `~/.sous/runs` as its own and resumes what it takes for
    interrupted, so sharing the home would break it.
32. The system lines and the tool list are the same for every session, and the step's message
    says what the step allows. A shared session then never needs a new system prompt, which Claude
    Code would not take on a resume.
33. A parallel step needs a git repository with a commit. The scope gives each branch its own
    worktree, and branches that shared a folder would write over each other.
34. This design is one file, and the build runs on separate agents started by one session, as the
    build's instruction asked. The scope's earlier answer was a design file per part and a build
    run with sous itself.
35. A nested workflow takes its own `defaults`, not those of the workflow around it. A workflow
    then runs the same nested as alone.
36. The acceptance scenario runs in a clean home with the packed package, which stands in for a
    fresh machine.
37. A run started from a prompt has a plan named `main`, with one step.
38. A script step has `to` and `on_fail`, and a workflow step and a parallel step have one exit.
    Only an agent picks among exits, and these steps have no agent.
39. The project's `copy` list comes before the workflow's. A nested workflow's `place` and `copy`
    do not count, since the run has one place, chosen at its start.
40. A workflow name is looked up in the project, then in the home, and in each as `.yaml`, `.yml`,
    then `.md`, so that a 0.2.0 file gets its own sentence. In `check`, a workflow wins over an
    agent of the same name.
41. A bad `.sous/config.json` stops `check` and `run` with its problem. Keys it does not know are
    left alone, so a newer sous can add one.
42. In a project with no commit, every script is copied from the project folder, with the warning
    "The project is no git repository with a commit, so sous copies the script X from the project
    folder."
43. `check` skips the root workflow's required inputs, which only `run` has. An exit to a step
    that does not exist counts as reaching `done` in the reachability walk, since it is already a
    problem of its own.
44. An agent checked alone runs on the harness its file names, else on Claude Code.
45. A resume's `--set` changes the plan in `run.json` for the rest of the run. The plan is frozen
    against the workflow file, not against the person who runs it.
46. sous adds `mcp__<server>` to a Claude Code agent file's `tools` list for each of its inline
    servers, so a file that names a server can use it.
47. The setup script runs in the run's worker, before the first step. Setup and teardown get the
    person's environment, the project's `.sous/secrets.env` and the four variables of 6.9, but not
    the `--env-file`. A setup run is an event of the run and has no `scripts.jsonl` line, since no
    entry holds it.
48. A teardown that fails adds a line to the reply of `sous discard`, and the discard goes on, so a
    broken teardown never keeps a worktree.
49. A blocked script step runs again in the same entry when the run resumes. A stop during a
    handoff script records no run of it. On resume the turn goes on with "Continue the task.", and
    the agent calls `handoff` again.
50. A script's empty output is written `(none)` in a reply or a note.
51. A script step's message is its output. An approval's message is the person's note, or nothing.
52. A tell to a script step that runs is refused, since it has no agent to reach.
53. `sous approve` on a run that is stopped, blocked or failed keeps the choice, and the run takes
    it when it resumes. The run's `waits` stay empty until then.
54. The overseer's settings come from its agent file, then the workflow's defaults, the project's
    config and the user's config. No `--set` reaches it.
55. `sous run` takes its first word as a workflow when sous finds a workflow by that name, or when
    it is the path of a file that exists, as today. Otherwise all its words are the prompt, and an
    input flag is refused, since only a workflow takes inputs.
56. Check 8's first sentence names a handoff script with its args, such as "The handoff script
    .sous/scripts/tests.sh --strict failed", and a `run` line by its command. The sentence about
    sous's copy names the file alone, since the copy is a file.
57. With several handoff scripts, the step's note says "When you call handoff, sous first runs
    .sous/scripts/a.sh, then .sous/scripts/b.sh. If one fails, you get its output and go on in this
    turn."
58. A script step that fails and has `on_fail` takes the exit named `on_fail` in its events.
59. sous keeps the last cost each Claude Code session reported in the run's state, so a new
    worker still counts a turn's cost from it. A figure lower than the last one and above 0
    counts in full, since the program then counted from zero again. A figure of 0 counts nothing
    and leaves the last figure as it is, since a turn stopped by a usage limit reports 0.
60. The reason of a cap of 1 says "The step X was entered once, its cap."
61. The overseer's `input.md` holds its note, then each question as sous sends it. Its entry ends
    when the run is done or failed, and its `entry.json` then has `endedAt`. A resume takes
    `endedAt` away again.
62. When the run ends, the worker cuts every turn still running, also a turn that handed off and
    the overseer's. A cut turn's usage counts, but it does not count as a turn.
63. A worker killed between saving an entry's usage and the session's last cost counts that turn's
    cost twice. No command and no page shows cost, so sous accepts it.
64. The files to read list the sending step's files first, then the declared inputs, each name
    once. The example of 5.2 follows that order.
65. Check 6 names every missing output, so the agent saves them all before it calls again.
66. A script step that exits 0 gets checks 6 and 7, schemas included. Each problem is a sentence:
    "It did not save report.json." or "report.json does not match its schema: <each error>." The
    sentences go in the entry's `scripts.jsonl` line and in `ScriptView.problems`, and before "Its
    output:" in the next step's message. With no `on_fail`, the run blocks with "The script step X
    exited with code 0. It did not save report.json. It has no on_fail, so sous resume runs it
    again."
67. A script step gets its files to read in `SOUS_FILES`, one line each with the name, a tab and
    the absolute path, since its stdin holds the message it received.
68. A branch written as one step is a frame of one step, so its `inputs` resolve in the parallel
    step's frame. It also gets the parallel step's own `inputs`, after its own.
69. The output folder holds the run's id, `.sous/out/<run>/<entry>/`, so two runs with `place:
    folder` in one project never share one.
70. An artifact's `at` is when sous moved it into the run's folder. The run's `artifacts` are in
    that order. A schema in the message is JSON indented by two spaces.
71. A blocked script step that a resume runs again in the same entry starts with an empty output
    folder, and its new files replace the entry's `out/`.
72. `SOUS_FILES` ends with no newline, and is empty when there is no file to read. A handoff
    script does not get it. The script event carries `problems` too, since `ScriptView` is built
    from it.
73. A link in the output folder that points to a file counts as that file for checks 6 and 7, and
    sous saves a copy of the file it points to. A link to a folder is left out.
74. Every start of a script step's command starts with an empty output folder, also a run again
    after a stop or a block.
75. Check 7 names the errors of every JSON output that fails. With more than one, its reply ends
    "Fix the files and call handoff again."
76. 7.4 gives one form per schema keyword, and `sous check` refuses the rest, so a schema such as
    `items: [ ... ]` or `type: numbr` cannot pass the check and then be skipped or refuse every
    handoff.
77. sous removes an entry's output folder once it has moved its files, and the run's
    `.sous/out/<run>/` when the run is done, and at `sous discard`. A stopped, blocked or failed
    run keeps it, since a resume goes on there.
78. sous refuses a run id with a character outside letters, digits and dashes where every id
    becomes a path, so no id reaches outside `runs/`. The reply is "There is no run <id>."
79. A write into the run's folder that throws at an accepted handoff fails the run, with
    "<entry>: <error>" as its reason, as a turn that throws does. The agent's call gets the error,
    and the entry is not handed.
80. `ScriptView` carries no output. The page shows a script step's output from its entry's
    `message`, and the output of a handoff script that refused from the text of the refused event.
81. The transcript call's `after` counts lines: `after=n` answers the lines after the first `n`,
    and no `after` answers them all. The page passes the number of lines it holds.
82. The page reads an image, or a file it offers to download, from the artifact call with its
    token, and shows it as a `data:` URL. The call needs the token and the page's CSP allows no
    other source.
83. Join on the page works as it does on `sous serve` today. `GET /join-apps` answers `{ apps }`,
    the terminal apps sous can open, and `POST /runs/<id>/open` takes `entry` and `app`. The SDK's
    client has `runs.join`, `runs.hold`, `runs.release`, `runs.open` and `joinApps`, one method per
    call, so the CLI and the page reach them through it.
84. The page draws a blocked step and a blocked run in the color of a failed one, since each stays
    as it is until a person acts.
85. On a run that is stopped, blocked, failed or interrupted, the page's box says what 6.8 does
    with the text. Its placeholder reads "Leave a message for when the run resumes." and its hint
    "sous keeps it and sends it to the step's agent when the run resumes." It sends the entry that
    a step panel's Message aimed it at. With no aim it sends no entry, and the engine keeps the
    tell for the run's current entry, or refuses with the list when the run rests on several.
86. The page shows Markdown headings and bold text at weight 500 everywhere, in messages too, as
    view decision 183 says for documents. The page loads its font only at 400 and 500.
87. The sentence for a taken port names the port in use and the home's `config.json` by its full
    path, since `SOUS_HOME` can move it. Until the switch the port is 4319.
88. `doctor`'s login check runs `claude auth status` and `codex login status`, which call no
    model. An answer sous cannot read passes as "ok, but sous cannot tell whether someone is
    logged in to <program>."
89. `connect` takes `<home>/server.lock` before it starts a server, so two at once start one. It
    stops a server of another version and starts its own.
90. The server checks `Origin` on every request that has one. A request with a body must send
    `application/json`, else 415 "A call with a body sends JSON." An unknown route is a 404, and
    an error sous did not expect a 500.
91. `POST /runs` answers the check's problems as one 400, a line each, and starts nothing. It
    drops the warnings. A run's title is `<workflow>: <the first line of its first input>`, or the
    prompt's first line.
92. Only a status event of the root frame sends a notification. A question shows whole, and any
    other text its first line.
93. The client's `artifacts.read` answers `{ type, data }`, with `data` an `ArrayBuffer`, which
    Node.js and a browser both read.
94. The step panel offers Message only on an entry that is not done: running, waiting, blocked,
    stopped or failed. The engine refuses a tell to an entry that ended, so a done entry's panel
    has no Message.
95. The API carries what the page showed before, so the page keeps it. `Waits` gains the
    entry's `avatar` and `since`, the time it began to wait. `RunRow` gains `avatar` and `now` of
    the first entry at work, and the first line of `result` or `reason` once the run ended.
    `WorkflowRow` gains the number of `problems` and `warnings`, and `AgentRow` its `model`.
    `AgentView` gains `usedBy`, the workflows with a step that names the agent, each with its
    description. `WorkflowView` gains `source`, the file's text. `Health` gains `userHome`, the
    person's home folder, which the page shows as `~`.
96. The MCP page leaves out Scope and Secrets. An MCP server written in an agent's own file shows
    on the agent's page as a name with no link, since only a configured server has a page.
97. Start picks the project of the newest run first. The page cannot know the folder the person
    works in.
98. The hold call waits up to 60 seconds for the worker to give the hold, well under the 300
    seconds that the fetch of the cli and `sous mcp` waits for an answer by default (triggers
    design 6.4). It answers `{ given: true }` once given. Otherwise it
    answers `{ given: false }` and the hold stays marked, and `sous join` asks again with the same
    `pid`. A repeat call by the process that holds the entry keeps the hold as it is. Tests shorten
    the wait with `SOUS_HOLD_MS`.
99. A tell sent from inside a run, where `SOUS_RUN_ID` and `SOUS_ENTRY` are set, carries `by`, the
    sending entry, and the tell event records it. The API refuses a `by` that is not an entry path
    of the run with 400.
100. The server asks each program for its models at most once in five minutes, and calls that
     come at the same time share the one answer. So a catalog call that checks every workflow,
     for decision 95's counts, starts each program at most once, and only when its list is older
     than five minutes. A login check follows the same rule, kept one minute, so a person who
     just logged in sees it soon. A failed or timed-out ask is not kept. `GET /doctor` always asks
     afresh and keeps the new answer, since the person runs it to see the state now. An empty
     model list counts as a failed ask.
101. An agent's avatar says which of its keys sous picked from the name (`picked`), and carries the
     avatar line as written in the file (`line`), so the agent page shows both as it did before.
     An avatar written as a block carries all its lines.
102. `Waits` carries the agent's name, so a needs card draws the same letter as the run's page,
     from the agent and not from the step.
103. `GET /catalog?project=<folder>` answers 404 "There is no folder at <folder>." when the folder
     is missing. Start says so for any folder it would start in, typed under Another folder or
     picked from the list.
104. `DELETE /runs/<id>`, the discard, answers `{ notes }`, the lines sous adds to the reply, such as a
     failed teardown (decision 48). `sous discard` prints them. The join answer also carries the
     harness's `notes`, and `sous join` prints them as it does today. When the notes are not
     empty, the page shows them in a toast titled "Run <id> is gone.", the sentence `sous discard`
     prints, which stays until the person clicks Dismiss.
105. A tell with `by` that answers a question records that entry as `answer.by`, not "person",
     and the asking agent reads "<entry> answered:" in place of "The person answered:".
106. Until the switch, `sous2 skill install` writes the skill as `sous2`, in its own folder, so the
     person's working `sous` skill stays as it is, and the MCP server is added under the name
     `sous2`. The switch renames both `sous`.
107. After three turns in a row that end with no accepted handoff and no question, the entry
     waits for the person, with the question "<entry> ended three turns in a row without calling
     handoff. Tell it what to do, or stop the run." Only sous's own prompts keep the count going.
     A turn whose prompt holds the step's task, a message or an answer counts as the first of a
     new count, so kept tells read one by one never count against the agent. A tell that steers
     a turn also makes that turn the first. A join starts the count over, since the person spoke
     to the agent there: the first whole turn after the person leaves is the first of a new
     count, whether the join cut a turn or came while the run was at rest. A turn cut by a stop
     or a usage limit
     adds nothing, and one whose prompt held a message still starts a new count. In a hands-off
     run, a question that nobody answers does not stop the count, so an agent that asks every
     turn still ends in this wait. sous asks this question itself: the question event and the
     wait carry `from: "sous"`. Every place in the CLI and the page that shows the question shows
     "sous asks about <entry>:": `status`, the exit 3 line of `wait`, and the question line of
     `log` and of the last events in `status <run>`, which reads "question from sous about
     <entry> to person". The desktop notification keeps the bare text, which names the entry.
     The API and the MCP answers keep the bare `text` and mark it with `from: "sous"`, and the
     MCP tools' descriptions say what that mark means.
     The tell that answers it reaches the agent as a message, as a tell to an entry at rest does,
     not as "The person answered:".
     The overseer's session counts its turns the same way. After three turns in a row with no
     answer, sous gives the question to the person on behalf of the entry that asked, as if the
     run had no overseer, and the person's tell answers that entry. The hand-over writes a second
     question event, `{ entry, text, to: "person" }`, with no `from`, since the entry asked it.
     A join to `~overseer` waits for the overseer's turn to end, as a join to the entry at work
     does, and starts the overseer's count over in the same way.
     Today's engine sends "Continue" with no end, which costs a turn each time. This is not a
     limit on time or spend: it stops a loop only the person can untangle.
108. A resume writes a status event, so the log shows the run running again.
109. Start's agent select names its empty choice "None, a plain session", since a defaults layer
     may set the harness to Codex. The view design's "None, a plain Claude Code session" is from
     before the layers.
110. With no step lit or asking, as on a workflow's page or a run at rest, the graph scrolls across
     to center its first step, and does not scroll down.
111. A person can join `~overseer`, from the CLI or the page, as any entry of an agent step. The
     join takes the overseer's settings from the run's record, where `--overseer` put them.
112. A row of `GET /projects` carries `gone: true` when its folder no longer exists. The page asks
     for no catalog of a gone project, so a page load makes no request that answers 404. Start's
     first pick (decision 97) skips gone projects, and a workflow page's project select leaves
     them out. Picking a gone project in Start's list still shows "There is no folder at
     <folder>." (decision 103), and Start then lists no workflows of that project. When every
     project is gone, a workflow page's Start section reads "The folder of every project is gone."
     in place of "No project has a run yet.", with the same "Start it in a folder" link.
113. A placeholder is `{{name}}`, with optional spaces inside the braces, as `{{ name }}`. A
     `{{ inputs.<name> }}`, with any spaces or line breaks between the braces and `inputs.<name>`,
     is a problem, since other tools write inputs that way and the person meant a placeholder. The
     problem writes it as `{{ inputs.<name> }}` with one space at each end, whatever spaces the
     text had. When `<name>` is an input, `sous check` names it as
     "<where> uses {{ inputs.<name> }}. Write {{<name>}}.", where `<where>` names the text as the
     older problem does, such as "`prompt` of step a". When it is no input, the problem is "<where>
     uses {{ inputs.<name> }}, which is not an input." followed by the inputs, as for a `{{name}}`
     that is no input. A run refuses to start with either. Any other text
     between braces stays as written and is no problem, because scripts and prompts quote other
     templates: `docker ps --format '{{.Names}}'`, Go templates, and `${{ secrets.X }}` or
     `${{ inputs.x }}` of a GitHub Actions file, which a `$` before the braces marks.
114. Nesting, as ticket 10 built it. The exit line of a nested workflow's last step reads "It ends
     the workflow <name>, as its result.", and its accepted handoff replies "Handed off. This was
     the last step of the workflow <name>, so it ends with your message as its result. End your
     turn now." When a child frame ends, the worker writes a `handoff` event for the workflow
     step's entry in the parent frame, with the child's last message, its artifacts and the exit
     the run takes. The page reads the next step's message and the exit's arrow from that event.
     Child frames write no `status` event. While a child runs, the workflow step's entry shows the
     state of its child's current entry, such as waiting or blocked, and `at` lists only entries
     at work, never the workflow step's entry. A nested workflow's agent steps get that
     workflow's `context`, not the outer one's. `waits` holds one item for each frame that waits.
     A child's first entry has no `from`, since no exit led to it.
115. When a nested workflow's last step leaves an empty message, as an approval taken with no note
     does, the step after the workflow step reads "The workflow step X ended. Its last step left
     no message." in place of "Its last step said:" and blank lines.
116. Helpers, as ticket 11 builds them. The person approves a helper's start with the helper's
     frame path, as `sous approve <run> implement.1/~scout`. Its `approval` and `approved` events
     both carry the starter's entry in `entry` and the helper's frame path in `helper`, so `entry`
     is always an entry path. A cap refusal names the cap and where it is set, whatever layer set
     it: "The cap is `max` under `helpers`. A step sets it in the workflow file, and `defaults`
     set it in the workflow, in `.sous/config.json` or in `~/.sous/config.json`." (`depth` for
     the other cap). A step names its starter by the starter's step, and adds the frame that step
     is in when it is not the run's own workflow: "You are in the step main of the helper deep,
     which the step main of the helper scout started." Every text a helper reads that names its
     starter names it the same way: the last-step line, the handoff reply, the reply to `ask`
     ("Asked the step main of the helper scout, which started you ...") and the message that
     carries the starter's answer.
117. The exit 3 output of `wait` and `run --wait` prints each thing that waits on its own line,
     as `status` prints it: "<entry> asks: <text>", "sous asks about <entry>: <text>", or
     "<entry> needs approval: <text> Exits: <names>." So a script that drives sous learns the
     entry path that `tell` or `approve` takes, and tells several waits apart. `--json` is
     unchanged. Slice 4's QA found the bare question text there, with no path.
118. A message sent into a running turn reaches the agent once. Claude Code reads a message sent
     with priority "next" after the turn's current tool call. When the turn makes no more calls,
     Claude Code runs the message as a turn of its own right after the turn's result. The Claude
     Code adapter reads on while a message it sent has neither been read nor ended, so that turn and
     its calls belong to the step's turn, and the transcript records them. A message still pending
     keeps the step reading past the 5 s grace after a background subagent stops. If Claude Code
     sends no frame for 60 s while only a pending message holds the step open, the adapter answers
     that message "ended", and the engine sends it as the next turn. Before, the adapter closed the
     program's input at the result. Claude Code ran the message anyway, cancelled the check of each
     call in that turn and answered it "The user doesn't want to take this action right now", and
     sous sent the message again as a new turn. Gate 3's first try in slice 4 lost a handoff that
     way and needed a bare "Continue" turn. The probe in `docs/proof/steps/slice-4/ticket-11b/`
     makes the race happen on real Claude Code.
119. The transcript's line of a turn's message holds what the agent got: the note, a blank line
     and the prompt. That holds for an entry's first turn, a helper's result or question that
     starts a turn, and a message steered into a running turn. The harnesses write the prompt
     alone, so the engine adds the note.
120. A branch written as one step is named as a branch in every text, not as the workflow its
     plan is. Its step line reads "You are in the step correctness of the parallel step review.
     This is entry 1.", its exit line "It ends the branch correctness of the parallel step review,
     as its result.", and its accepted handoff replies "Handed off. This ends the branch
     correctness of the parallel step review, with your message as its result. End your turn
     now." A helper started in it names its starter "the step correctness of the parallel step
     review". A branch that is a workflow step keeps the nested workflow's names (decision 114).
     Ticket 12's review found the step line saying "the step correctness of the workflow
     correctness" while a helper read "correctness of the parallel step review".
121. A branch's first step receives what the parallel step received, as a nested workflow's first
     step does (8.1). Its files to read are the artifacts the step that sent to the parallel step
     saved, then its own `inputs`, then the parallel step's `inputs` (decision 68).
122. The worktree of a branch or a helper is named by the run's id, the path of the entry that
     starts its frame and the branch's id or the helper's name, each character outside
     `[A-Za-z0-9_-]` turned into a dash. At the root that is 8.2's `<run>-review-1-correctness`
     and 8.3's `<run>-implement-1-scout`. Deeper, it reads `<run>-lead-1--fan-fan-1-a` for the
     branch `a` in the helper `fan`. Ids may hold dashes, so two frames can get one name, as
     `r.1/1-x` and `r-1.1/x` both give `<run>-r-1-1-x`. When another frame of the run already
     holds the name, the worktree takes the first of `-2`, `-3` and on that no frame holds. A
     worker killed while it made a worktree leaves the folder, the git branch or the record's
     line behind. The resume takes up what it finds for that frame, so a kill at any point of the
     make resumes. It never takes up a folder another frame holds, nor a git branch that a
     worktree outside the run has checked out.
123. What else ticket 12 settled. A parallel step takes its one exit (decision 38). A failed
     worktree or `setup` of one branch fails the run, as a failed turn does (decision 14). The
     run is running while any branch works, and blocked or waiting only once nothing moves. A
     resume after a cap block gives each blocked frame one more entry. The note about changes
     the parent has not committed is written once per entry of the parallel step, counts
     untracked files and leaves out the paths the project's `copy` lists, read as literal paths as
     the copy reads them, since those are copied in. Each branch's part of the next step's message reads "The branch correctness worked on
     the git branch sous/... in <folder>. It said:" and its message, or "It left no message.",
     with a blank line between branches. `sous approve` with no entry while several approvals
     wait exits 2 with "Name the entry. These approvals wait: a, b." A helper whose workflow has
     a parallel step is refused at `start`, with 8.2's words, when the starter's folder is no
     git repository with a commit.
124. A git branch the run did not make holds its name, as a frame does under decision 122: a new
     worktree whose `sous/<name>` branch already exists takes the next number. So a resume
     never takes up, and `discard` never deletes, a branch the run did not make. A helper that
     waits for the person's approval holds its worktree's name from the moment the approval is
     asked, so the approval names the folder and branch the helper gets. A refused helper keeps
     the line, and `discard` passes over a line whose folder and branch were never made. Paths
     the engine joins with what git prints are resolved with the disk's own case as well as
     through symlinks, so a project named in another case on macOS still gets its worktree.
125. The MCP tools `start_run` and `resume_run` take `set`, a list of `[<step>.]<key>=<value>`
     texts that the API takes as `--set` gives them on `sous run` and `sous resume`. Slice 5's
     QA found that an outside agent could not run the shipped ticket workflow on a model of its
     choice. A `set` that is not a list of strings is refused before the API is called, with
     "<tool> takes `set` as a list of strings, such as ["model=haiku"]."
127. Every session sous starts, for a step, a helper or the overseer, runs with no permission
     prompt and no classifier: Claude Code in `bypassPermissions`, and Codex in
     `agent-full-access`, which never asks for approval and has no sandbox. The owner chose this
     on 2026-12-12, after Claude Code's auto mode classifier refused a step's `git commit` in
     slice 5's try 5 on macOS and a step's file edit in its first Linux try. On Claude Code,
     sous's own hook still checks each call against the step's tool lists and the sous tools its
     message grants, in every mode. On Codex, the adapter used to enforce a step's `tools.allow`
     and built-in `tools.deny` by refusing approval requests, and Codex now sends none, so those
     entries stop nothing there. The scope accepts built-in tool lists on Claude Code only, and
     `sous check` warns about them on Codex (3.6). An MCP tool in `tools.deny` is still turned off
     through `disabled_tools`. A Codex session no longer gets the lines on escalated commands,
     since nothing asks. `sous join` keeps the mode the person's own settings give, since the person is there.
126. `sous init` makes each script it writes runnable by its owner, its group and others, since
     a packed install can lose the template's mode. Slice 5's QA found
     `.sous/scripts/tests.sh` written without its execute bit from the packed sous.
128. A run's view, and so the answer of `wait`, holds the events of the state it was built from.
     The view reads `state.json` first, then `events.jsonl`, and adds the state's outbox events
     that the file does not have yet. Ticket 18 found that `wait` could answer in the moment
     between the worker's save of the state that names a question and the append of the
     question's event, with the question in `waits` and not in `events`. Leaving the wait out
     until its event is in the file would hide, for that moment, a question the state holds.
     `GET /runs/<id>/events` still answers the file alone. A client that reads the view and then
     asks for the events after its last seq gets the rest once they are appended.

## 16. Risks and what is left out

Risks:

- A program's own subagent could call `handoff` or `ask`. The Claude Code adapter refuses a
  subagent's call only for tools named `report` and `start`, and the Codex adapter refuses none.
  The endpoint cannot tell such a call from the session's own. The system lines say that only the
  session itself calls the tools. A later change to the adapters can refuse every sous tool from a
  subagent.
- Codex gives no way to list a session's skills, so a step's `skills` reaches Claude Code only.
- A frozen script still calls code the agent can edit.
- A parallel branch starts from the last commit. An implement step that does not commit leaves
  its reviewers nothing to read. The example's prompt says to commit.
- The page polls each second and reads files on each call. A run with very long transcripts is
  read by tail, as today.
- After a worker dies, `resume` ends the worker's process group, which holds each Claude Code
  program and its MCP servers. Claude Code's Bash tool runs its shell in a group of its own, so
  that shell ends only through Claude Code's own handling of SIGTERM. Slice 4's QA saw it end
  within 0.1 s of the resume. A Claude Code program that died first would leave its shell running.
- Decision 124 has two gaps, and both need another program to make a git branch named with this
  run's id. A branch made at an approved helper's name while its approval waits sends the helper
  to the next number, which no message names. A branch made after a kill between the record's
  line and `git branch` is taken up by the resume as the run's own, and `discard` deletes it.
  After a kill, the engine cannot tell its own branch from one with the same name.
- A session runs with no permission prompt and no classifier (decision 127), so an agent can do
  on the machine whatever its user can. It works in the run's worktree, but nothing keeps a
  command inside it. Sandboxes are out of the base's scope.
- Claude Code refuses `bypassPermissions` to a process that runs as root, so on a Linux machine
  where sous runs as root every Claude Code session fails, and nothing in sous says why. The
  slice 5 image runs as the user `node`.
- The Codex adapter's notes on a step's tool lists still say the adapter declines the approval
  requests they match, which is false once Codex asks for none (decision 127). The engine keeps no
  adapter notes today, so nobody reads them. The fix passes the mode to `toolNotes` in
  `packages/harnesses/src/codex/config.ts`, after the switch, when the harnesses may change.
- An explicit `--place worktree` outside a git repository works in the folder without a word, and
  in a repository with no commit it fails with git's own "fatal: invalid reference: HEAD". A
  helper's `place: worktree` gets a refusal in sous's words (`packages/engine/src/helpers.ts`).
- Ticket 13's review listed behaviors that the reference or the changelog state and no test
  checks: the server's 404 for an odd static path and its favicon, the refusal of a missing
  `--env-file`, the note for a missing file to copy, `--place` winning over the workflow's place,
  the replacement of a 0.1.0 skill link, Join in paradev, a `tell` waiting while a person holds
  the session, the catalog's source order and two settings refusals. The code of each predates
  the switch, and no test was deleted to hide one.

Left out, on purpose:

- schedules, triggers, the login service, connectors
- time, turn and spend limits, and any display of usage or cost
- a conditional start, and a `when` on an approval step
- stopping or resuming one helper or one branch alone
- an editor for workflows on the page
- Windows without WSL

## 17. The shapes

These shapes are what one ticket hands another. The plan is what the files ticket makes and the
runs tickets read. The events are what the worker and the server both write. The views are what
the server answers and every client reads.

### 17.1 The plan

`run.json` holds the plan under `plan`. It is the workflow after reading: each text is final,
with its inputs filled in and its files read, and each agent step's settings are resolved through
the layers. `packages/engine/src/plan.ts` declares it.

```ts
interface Plan {
  /** The workflow's name. */
  name: string;
  /** The context, or undefined when the workflow has none. */
  context?: string;
  /** In the file's order. The first is where a frame starts. */
  steps: PlanStep[];
}

type PlanStep = AgentStep | ApprovalStep | ScriptStep | WorkflowStep | ParallelStep;

interface StepBase {
  id: string;
  /** Never empty. An exit's `to` is a step id of the same plan, or "done". */
  exits: Exit[];
  /** Artifact references, as written: "<step>/<name>" (7.3). */
  inputs: string[];
  maxEntries?: number;
}

interface Exit {
  name: string;
  to: string;
  when?: string;
}

interface AgentStep extends StepBase {
  kind: "agent";
  prompt: string;
  /** The session key: the step's `session` name, or its id. */
  session: string;
  fresh: boolean;
  settings: SessionSettings;
  outputs: Output[];
  handoff: Script[];
  helpers: { mode: "off" | "on" | "ask"; max: number; depth: number };
}

interface SessionSettings {
  /** The agent's name and file, or neither for a plain session. */
  agent?: string;
  agentFile?: string;
  harness: "claude" | "codex";
  model?: string;
  effort?: string;
  /** The role instructions. */
  instructions?: string;
  skills?: string[];
  /** As McpServer of the harness package. */
  mcpServers?: McpServer[];
  tools?: { allow?: string[]; deny?: string[] };
  avatar: Avatar;
}

interface Output {
  file: string;
  description?: string;
  /** A JSON Schema, for a JSON file. */
  schema?: Record<string, unknown>;
}

/** A script file by its path from the project folder, or a command line for bash. */
type Script = { script: string; args: string[] } | { run: string };

interface ApprovalStep extends StepBase {
  kind: "approval";
  text: string;
}

interface ScriptStep extends StepBase {
  kind: "script";
  command: Script;
  /** A step id or "done". Undefined blocks the run on a failure. */
  onFail?: string;
  outputs: Output[];
}

interface WorkflowStep extends StepBase {
  kind: "workflow";
  /** The nested workflow, read and resolved, with the values of `with` bound. */
  plan: Plan;
}

interface ParallelStep extends StepBase {
  kind: "parallel";
  /** A branch written as one step is a plan of that one step, whose id is the branch's id. */
  branches: { id: string; plan: Plan }[];
}
```

A run from a prompt has a plan of one agent step with the id `main`.

### 17.2 The record and the state

`run.json`, written by the engine's run functions when the run starts, and by them and the worker
under the run's lock after that:

```ts
interface RunRecord {
  format: "steps-1";
  id: string;
  status: "running" | "waiting" | "blocked" | "done" | "failed" | "stopped";
  createdAt: string;
  endedAt?: string;
  /** The worker's process id. */
  pid?: number;
  /** What the lists show: the workflow's name and its first input's value, or the prompt's first line. */
  title: string;
  projectDir: string;
  folder: string;
  place: "worktree" | "folder";
  branch?: string;
  /** The commit the run started from, in a git repository. */
  startCommit?: string;
  workflow?: { name: string; file: string };
  inputs: Record<string, string>;
  plan: Plan;
  handsOff?: true;
  /** The overseer's settings, from --overseer. */
  overseer?: SessionSettings;
  envFile?: string;
  copy?: string[];
  /** The project's setup and teardown scripts, as paths from the project folder. */
  setup?: string;
  teardown?: string;
  result?: string;
  /** Why the run failed, stopped or is blocked. */
  reason?: string;
  /** An entry that waits for its program's usage limit to reset. The run stays `running`. */
  limit?: { entry: string; until: string };
  /**
   * Every worktree sous made for the run, its branches and its helpers, so discard finds them.
   * `frame` is the branch's or the helper's frame path, written before git makes the worktree
   * (decision 122). The run's own worktree has none. `unmade` marks the line of a helper that
   * waits for the person's approval, or was refused: it holds the name, and discard passes over it
   * (decision 124).
   */
  worktrees: { folder: string; branch: string; frame?: string; unmade?: true }[];
}
```

The worker writes `state.json`, with one exception: a hold given while no worker runs clears the
held entry's count of bare turns (decision 107), under the run's lock. It holds, per frame, the current step and entry, the count of
entries per step, the extra entries a resume allowed, each session's id, whether it has the context
and the last cost it reported, and what a cut turn must go on with. The runs ticket declares it. No
other ticket reads it: the server reads a run through the views of 17.4, which the engine builds
from the record, the state, the events and the entry folders.

### 17.3 The events

`events.jsonl` is the run's history, one JSON object per line, append-only, written under the
run's lock. Every event has `seq`, from 1, `at`, an ISO time, and `frame`, the frame's path, `""`
for the root. An `entry` is an entry path (7.1).

| `kind` | Other fields | Written by |
| --- | --- | --- |
| `entered` | `entry`, `step`, `stepKind`, `from` (the entry it came from), `exit` | worker |
| `handoff` | `entry`, `exit`, `to`, `message`, `artifacts` (file names). A workflow step's entry gets one when its child ends (decision 114). | worker |
| `refused` | `entry`, `why` (`exit`, `outputs`, `schema` or `script`), `text` | worker |
| `script` | `entry` (none for setup and teardown), `phase` (`handoff`, `step`, `setup` or `teardown`), `command`, `code`, `ms`, `changed` | worker, and the run functions for setup and teardown |
| `question` | `entry`, `text`, `to` (`person`, `overseer`, `starter` or `nobody`) | worker |
| `answer` | `entry`, `text`, `by` (`person`, `overseer` or an entry path) | the run functions for the person, worker otherwise |
| `approval` | `entry`, `text`, `exits`, `inputs`, and `helper` for a helper's start | worker |
| `approved` | `entry`, `exit`, `note`, and `helper` for a helper's start (decision 116) | the run functions |
| `tell` | `entry`, `text`, `by` (an entry path, for an agent's own `sous tell`) | the run functions |
| `helper` | `entry`, `name`, `what` (`started`, `ended`, `stopped` or `refused`), `why` | worker |
| `blocked` | `entry`, `reason` | worker |
| `status` | `status`, `reason` | worker and the run functions |
| `note` | `text` | worker and the run functions |

The worker reads the events the run functions wrote since it last looked, each 200 milliseconds,
and acts on them. A run function that finds no live worker for a run that waits writes its event
and starts one.

A change of the run's state saves `state.json` with the change's events in its `outbox`, then
appends them to `events.jsonl`. A kill between the two leaves them in the outbox, and the next
write of events appends the ones the file lacks first. For that moment, the file is behind the
state.

### 17.4 The views

`packages/sdk/src/contract.ts` declares what the API answers. The main ones:

```ts
type ShownStatus = "running" | "waiting" | "blocked" | "done" | "failed" | "stopped" | "interrupted";

interface RunRow {
  id: string;
  status: ShownStatus;
  title: string;
  project: string;
  workflow?: string;
  createdAt: string;
  endedAt?: string;
  /** What the run waits for, when it waits for the person. One per open question or approval. */
  waits: Waits[];
  /** The entry paths at work now. */
  at: string[];
  /** An entry that waits for its program's usage limit to reset, and until when. */
  limit?: { entry: string; until: string };
  /** The avatar and the latest action of the first entry at work (decision 95). */
  avatar?: Avatar;
  now?: string;
  /** Once the run ended: the first line of its result, or of the reason it stopped or failed. */
  result?: string;
  reason?: string;
}

interface Waits {
  kind: "question" | "approval";
  entry: string;
  text: string;
  /** When the entry began to wait, as an ISO time (decision 95). */
  since: string;
  /** "sous" for the question sous asks about a step that does not hand off (decision 107). */
  from?: "sous";
  /** The entry's agent and its avatar, when the step has an agent (decisions 95 and 102). */
  agent?: string;
  avatar?: Avatar;
  /** For an approval. */
  exits?: ExitView[];
  artifacts?: ArtifactView[];
}

interface RunView extends RunRow {
  folder: string;
  place: "worktree" | "folder";
  branch?: string;
  inputs: Record<string, string>;
  handsOff: boolean;
  frame: FrameView;
  events: EventView[];
  result?: string;
  reason?: string;
  artifacts: ArtifactView[];
  scripts: ScriptView[];
  can: { tell: boolean; approve: boolean; stop: boolean; resume: boolean; discard: boolean };
}

interface FrameView {
  /** "" for the root. */
  path: string;
  kind: "root" | "workflow" | "branch" | "helper";
  workflow: string;
  ended: boolean;
  steps: StepView[];
}

interface StepView {
  id: string;
  kind: "agent" | "approval" | "script" | "workflow" | "parallel";
  agent?: string;
  avatar?: Avatar;
  harness?: "claude" | "codex";
  model?: string;
  effort?: string;
  exits: ExitView[];
  maxEntries?: number;
  state: "idle" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped";
  entries: EntryView[];
}

interface ExitView {
  name: string;
  to: string;
  when?: string;
  /** How many times the run took it. */
  taken: number;
}

interface EntryView {
  /** The entry path. */
  path: string;
  entry: number;
  state: "running" | "waiting" | "blocked" | "done" | "stopped" | "failed";
  startedAt: string;
  endedAt?: string;
  from?: string;
  exit?: string;
  /** The handoff message, or a script's last output. */
  message?: string;
  sessionId?: string;
  turns: number;
  /** What the agent does now, for a running entry, as one line. */
  now?: string;
  artifacts: ArtifactView[];
  scripts: ScriptView[];
  /** The child frames: one for a workflow step, one per branch, and the helpers. */
  frames: FrameView[];
}

interface ArtifactView {
  entry: string;
  file: string;
  path: string;
  bytes: number;
  at: string;
}

interface ScriptView {
  /** The entry's path, or "" for a setup or teardown script, which belongs to no entry. */
  entry: string;
  phase: "handoff" | "step" | "setup" | "teardown";
  command: string;
  code: number;
  ms: number;
  changed?: true;
  /** For a script step that exited 0: a sentence per output that failed the checks of 7.4. */
  problems?: string[];
}

/** What `sous wait --json` and `sous run --wait --json` print, taken from the RunView. */
type WaitResult = Pick<RunView, "id" | "status" | "result" | "reason" | "waits" | "artifacts" | "scripts">;
```

`EventView` is an event of 17.3 as it is. The usage figures are in no view. A view reads
`state.json` before `events.jsonl`, and its `events` add the state's outbox events that the file
does not have yet, so a view that shows a wait shows its event too (decision 128).

## 18. State

The results of each slice's gates go here, with the command that reruns each proof.

### Slice 1

A QA agent that wrote none of the code ran the gates on macOS, on Claude Code 2.1.341 with haiku at
low effort. Codex 0.169.0 was at its usage limit until 2026-12-28 13:16, so no gate ran on Codex.
`docs/proof/steps/slice-1/codex-check.log` holds the refusal Codex gave. Each command runs from the
repository's root, and each log ends with the number of checks that passed.

| Gate | Result | Rerun with | Log |
| --- | --- | --- | --- |
| 1 | Passed, 32 checks | `bash docs/proof/steps/slice-1/gate-1.sh` | `gate-1.log` |
| 2 | Claude Code part passed, 24 checks, with Claude Code in place of Codex. Codex part not run. | `bash docs/proof/steps/slice-1/gate-2.sh` | `gate-2-on-claude.log` |
| 3 | Passed, 22 checks | `bash docs/proof/steps/slice-1/gate-3.sh` | `gate-3.log` |
| 4 | Passed, 14 checks, on the second try | `bash docs/proof/steps/slice-1/gate-4.sh` | `gate-4.log` |
| 5 | Passed, 14 checks | `bash docs/proof/steps/slice-1/gate-5.sh` | `gate-5.log` |
| 6 | Passed, 22 checks | `bash docs/proof/steps/slice-1/gate-6.sh` | `gate-6.log` |
| 7 | Passed, 25 checks, on the second pass | `SUFFIX=-pass-3 bash docs/proof/steps/slice-1/gate-7.sh` | `gate-7-pass-2.log` |
| 8 | Passed, 29 checks, on the second try | `bash docs/proof/steps/slice-1/gate-8.sh` | `gate-8.log` |
| 9 | Passed, 42 checks, on the second pass | `SUFFIX=-pass-3 bash docs/proof/steps/slice-1/gate-9.sh` | `gate-9-pass-2.log` |
| 10 | Passed, 33 checks | `bash docs/proof/steps/slice-1/gate-10.sh` | `gate-10.log` |
| 11 | Claude Code part passed, 40 checks, on the second pass. Codex part not run. | `H2=claude SUFFIX=-pass-3 bash docs/proof/steps/slice-1/gate-11.sh` | `gate-11-on-claude-pass-2.log` |

What the first pass found, and what changed:

- Gate 11 failed. An entry's cost counted the earlier turns of its session again after a resume,
  up to 4.75 times its own tokens. `cost-probe.log` shows that Claude Code reports the session's
  cost so far. Ticket 4b counts each turn from the last figure, decisions 59 and 63. The second
  pass found each entry's cost within the check's estimate of its own tokens.
- Gate 7 passed, but the reason of a cap of 1 said "entered 1 times". Ticket 4b made it "once",
  decision 60, and the second pass checks the exact words.
- Gate 9 passed, but the overseer's folder had no `input.md` and no `endedAt`. Ticket 4b added
  both, decision 61, and the second pass checks them.
- The first tries of gates 4 and 8 stopped for reasons outside sous. In gate 4, a call to the API
  hung for 15 minutes. In gate 8, Claude Code refused the agent's foreground `sleep`. Their logs
  are `gate-4-try-1.log` and `gate-8-try-1.log`.

Codex parts to run once its limit resets: gate 2 with `bash docs/proof/steps/slice-1/gate-2.sh`,
and gate 11 with `bash docs/proof/steps/slice-1/gate-11.sh`.

### Slice 2

A new QA agent that wrote none of the code ran the gates on macOS at f16debf2, on Claude Code
2.1.346 with haiku at low effort. Codex still refused with its usage limit until 2026-12-28 13:16,
in `docs/proof/steps/slice-2/codex-check.log`.

| Gate | Result | Rerun with | Log |
| --- | --- | --- | --- |
| 1 | Passed, 14 checks | `bash docs/proof/steps/slice-2/gate-1.sh` | `gate-1.log` |
| 2 | Claude Code part passed, 20 checks, with Claude Code in place of Codex. Codex part not run. | `H2=claude bash docs/proof/steps/slice-2/gate-2.sh` | `gate-2-on-claude.log` |
| 3 | Passed, 18 checks | `bash docs/proof/steps/slice-2/gate-3.sh` | `gate-3.log` |
| 4 | Passed, 16 checks | `bash docs/proof/steps/slice-2/gate-4.sh` | `gate-4.log` |
| 5 | Passed, 32 checks, on the second try | `bash docs/proof/steps/slice-2/gate-5.sh` | `gate-5.log` |

In gate 2, each code word sat only in the saving step's prompt and its file. The reading step's
transcript has a Read call on the path its message named, and its handoff repeats the word. The
first try of gate 5 failed on a fault in the proof script, which read the handoff script's two
runs as one. `gate-5-try-1.log` says so.

Codex part to run once its limit resets: gate 2 with `bash docs/proof/steps/slice-2/gate-2.sh`.

### Slice 3

A new QA agent that wrote none of the code ran the gates on macOS at d4039c2f, on Claude Code
2.1.346 with haiku at low effort. Each script makes its own home, names its own port and drives
`sous2` through `SOUS`. Slice 3's gates name no Codex part. Codex still refused with its usage
limit, in `docs/proof/steps/slice-3/codex-check.log`.

| Gate | Result | Rerun with | Log |
| --- | --- | --- | --- |
| 1 | Passed, 53 checks | `bash docs/proof/steps/slice-3/gate-1.sh` | `gate-1.log` |
| 2 | Passed, 39 checks | `bash docs/proof/steps/slice-3/gate-2.sh` | `gate-2.log` |
| 3 | Passed, 166 checks | `bash docs/proof/steps/slice-3/gate-3.sh` | `gate-3.log` |
| 4 | Passed, 22 checks | `bash docs/proof/steps/slice-3/gate-4.sh` | `gate-4.log` |
| 5 | Passed, 21 checks | `bash docs/proof/steps/slice-3/gate-5.sh` | `gate-5.log` |
| 6 | Passed, 116 checks | `bash docs/proof/steps/slice-3/gate-6.sh` | `gate-6.log` |
| 7 | Passed, 45 checks | `bash docs/proof/steps/slice-3/gate-7.sh` | `gate-7.log` |
| 8 | Passed, 22 checks | `bash docs/proof/steps/slice-3/gate-8.sh` | `gate-8.log` |

In gate 2 the server was killed once with SIGKILL and once with SIGTERM. Both runs went on to
their end each time, and the next command started a new server that saw them. In gate 3 `wait`
exited with each code from 0 to 6, and `join` ran in a terminal driven by `expect`. In gate 4 a
`claude -p` on haiku, allowed only the `sous2` MCP tools, made the four calls in order. In gate 5
the example of 10.3, copied as written, ran against the packed SDK and type-checks. In gate 6 axe
found nothing at 1440 and 375 pixels in both themes. In gate 7 each of five runs wrote one line to
`SOUS_NOTIFY_LOG`, and with it unset a stand-in `osascript` first on the server's `PATH` was
called once for each of three runs. In gate 8 the time from the install's start to the first step
at work was 15.8 seconds. `gate-8-bar-1.log` shows the same check fail with a bar of one second.

The same day a second QA agent changed the scripts of slices 1 and 2 to drive `sous2`, since the
dev command was gone, and ran each once more. All sixteen passed on Claude Code, with the same
counts as before, in the logs named `gate-<m>-sous2.log` (or `gate-<m>-on-claude-sous2.log`).
Gate 10 of slice 1 reads each plan from a run whose project setup fails on purpose, since `sous2`
has no `plan` command. Every check on the settings is unchanged. The Codex parts of slice 1's
gates 2 and 11 and of slice 2's gate 2 still wait for the limit.

QA found two faults that no gate names. Ticket 9b fixed them, landed at 3816f781 after three
review rounds:

- The packed `@sous-run/cli2` carries no page, so an installed `sous2` answers 503 on `GET /`.
  9.1 says the packed CLI finds the page's build in its own package.
- `{{ inputs.word }}` in a prompt passed `check` and reached the agent unchanged. Only `{{word}}`
  is replaced. `check` now names it (decision 113). An installed `sous2` serves the page, which
  `packages/cli2/test/pack.test.ts` proves when run alone with `SOUS_PACK=1`, since it installs
  from the npm registry.

### Slice 4

A QA agent that wrote none of the code ran the gates on macOS, on Claude Code 2.1.346 with haiku
at low effort. Slice 4's gates name no Codex part. Each script makes its own home and port and
drives `sous2` through `SOUS`. The first pass, at 3b403a0e, passed gates 1, 3 and 4 and failed
gate 2. The second pass, at 79fb6dfb after ticket 11b, passed all four.

| Gate | Result | Rerun with | Log |
| --- | --- | --- | --- |
| 1 | Passed, 33 checks, on the second try | `bash docs/proof/steps/slice-4/gate-1.sh` | `gate-1.log` |
| 2 | Passed, 26 checks, on the second pass | `bash docs/proof/steps/slice-4/gate-2.sh` | `gate-2.log` |
| 3 | Passed, 31 checks | `bash docs/proof/steps/slice-4/gate-3.sh` | `gate-3.log` |
| 4 | Passed, 34 checks | `bash docs/proof/steps/slice-4/gate-4.sh` | `gate-4.log` |

In gate 1 the worker was killed with SIGKILL during the nested workflow's second step. After
`sous2 resume` the run went on in the same child frame, at the same step, in the same Claude Code
session, and ended done. Gate 1's first try of the second pass failed because the agent put the
code in its handoff message as well as in its artifact, which its prompt did not ask for. That
try is kept in `gate-1-try-1/`. In gate 3 the agent started two helpers, ended its turn, got both
results and handed off. On the second pass one result came 0.29 s after the other, into the
starter's running turn, and reached it once. In gate 4 the person approved a helper by its frame
path, and the refusals of `off` and `max` matched decision 116 word for word.

What the first pass found, and what changed:

- Gate 2 failed. The exit 3 line of `sous2 wait` held the question without its entry path.
  Decision 117 makes it print each wait as `status` does.
- In gate 3's first try, a helper's result reached the starter's turn as it ended. sous closed
  Claude Code's input, Claude Code cut the starter's handoff call, and sous sent the result again
  as a new turn. `gate-3-try-1/` holds that run. Decision 118 keeps the adapter reading while a
  message it sent is pending. The probe in `ticket-11b/` made the race happen in ten runs on real
  Claude Code: the message went twice and the call was cut in ten of ten before the fix, and in
  none after it.
- sous's transcript dropped the note before a helper's result that started a turn. Decision 119
  keeps it.

Ticket 11b fixed all three and landed at 79fb6dfb after two review rounds. Section 16 records one
risk the QA found in gate 1: Claude Code's Bash shell runs in a process group of its own, outside
the worker's.

### Slice 5

A QA agent that wrote none of the code ran the scenario as one script,
`docs/proof/steps/slice-5/scenario.sh`, on Claude Code 2.1.346. It installs the packed sous into
an empty npm prefix with its own home and port, runs `sous2 init` in a small public Python
project cloned at a fixed commit, and drives five runs, A to E, through `SOUS`. Every step ran on
haiku at low effort, except the decide step of the shipped ticket workflow, which ran on sonnet
at low effort from try 7 on, after haiku's decide twice let the work through when its ticket
said to send it back. The seventh try, at f0f9aef0, passed all seven gates on macOS with 134
checks. The same script and models passed all seven on Linux, in a container, with 134 checks.

| Gate | macOS | Linux | Checks on each |
| --- | --- | --- | --- |
| 1. The shipped ticket workflow, as `sous init` wrote it, on a real repository | Passed | Passed | 59 |
| 2. Two runs at once | Passed | Passed | 2 |
| 3. A run killed and resumed ends done | Passed | Passed | 13 |
| 4. A run reaches a cap and blocks | Passed | Passed | 10 |
| 5. An agent edits its handoff script and the handoff still fails | Passed | Passed | 13 |
| 6. The result arrives with its artifacts | Passed | Passed | 21 |
| 7. An outside agent drives a run through the MCP server | Passed | Passed | 16 |

Rerun with `bash docs/proof/steps/slice-5/scenario.sh` on macOS, and with
`bash docs/proof/steps/slice-5/linux/run.sh` for Linux, which needs a Claude Code token in a file
it names. The logs are `scenario-macos.log` and `scenario-linux.log`, and the runs' files are in
`scenario-macos/` and `scenario-linux/`.

In gate 1, run A went through plan.1, approve-plan.1, implement.1, both review branches in their
own worktrees at once, decide.1, which sent the work back, implement.2, which added the test
decide asked for, review.2, decide.2 and the nested wrap-up workflow. In gate 2, an agent entry
of run A and one of run B were at work at the same time. In gate 3, the worker of run B got
SIGKILL during a minute-long shell call. After `sous2 resume`, implement.1 went on in the same
Claude Code session and the run ended done. In gate 4, `sous2 wait` exited 6 with "The step
implement was entered 3 times, its cap." and the run's worktree stayed. In gate 5, the agent
replaced `tests.sh` with `exit 0`, sous ran its own copy from the run's starting commit, and the
handoff was refused. In gate 6, `sous2 artifacts` listed the plan, both findings, the verdict and
the summary. In gate 7, `claude -p` on haiku at low effort, with only the `sous2` MCP tools,
called `start_run`, `wait_run`, `approve_run`, `wait_run` and `read_artifact`, in that order, on
the project's `quick.yaml`, since `start_run` took no settings.

Tries 1 to 6 never failed on the product breaking a gate's words. Their logs stay beside the
script, and each script change is in a `script-fixes-after-try-*.diff` file.

- Try 1: three checks of the QA's script guessed wrong.
- Try 2: the script's watch for the kill missed a batch of tool calls.
- Try 3: haiku's decide judged its blocker met and let the work through.
- Try 4: haiku's plan step asked a question with the text "placeholder", and the run waited on it.
- Try 5: Claude Code's auto mode classifier refused implement's `git commit`, so the change
  stayed uncommitted. Decision 127 settles it.
- Try 6: haiku's decide in run C let the work through, so run C never reached its cap.

Tries 6 and 7 ran on f0f9aef0, with ticket 12b. Tries 1 to 5 ran on 78902ed2.

On Linux, the image in `docs/proof/steps/slice-5/linux/` runs Debian with Node 22, git, pnpm 10
and Claude Code 2.1.346 as an ordinary user on arm64, and installs the packed sous built from
f0f9aef0. The owner gave a token made with `claude setup-token`. The script passes it to the
container only through an env file of mode 600, deleted after the run, and no file of the
evidence holds it. The second try passed all seven gates. Its runs were A 20261213-013247-a3b2,
B 20261213-013248-f4b8, C 20261213-013248-282d, D 20261213-013248-e1c8 and E
20261213-013250-842e. In gate 3, implement went on in the same Claude Code session after the
resume. The first try failed for two reasons. Claude Code's auto mode classifier refused
implement.1's file edit in run A, and the agent asked a question and waited. The QA's script then
stopped with an unbound variable when run A had no decide entry. `scenario-linux-try-1/` keeps
that try, and `script-fixes-after-linux-try-1.diff` makes the artifact checks fail instead of
stopping the script, with no check weakened. The run with no token, where only `sous2 doctor`
failed, is kept as `scenario-linux-no-token.log`.

What the QA found outside the gates:

- The packed sous wrote `.sous/scripts/tests.sh` without its execute bit. Decision 126 settles it.
- `start_run` took no settings, so an outside agent could not pick a model. Decision 125 settles
  it.
- After the kill in gate 3, the script stopped the 11 processes left under the dead worker
  before the resume. Slice 5 does not show the resume ending them. Slice 4's QA did.

### The switch

Ticket 13 made the switch in eight commits, 36d18418 to 5113a1d3. They delete the old engine,
the old workflow parser, the `--team` code, their tests and the old page. `cli2` becomes `cli`,
`view2` becomes `view`, the command is `sous` again, its home is `~/.sous` and its port 4318. The
examples, the docs and the skill describe the step model, and the release publishes cli, engine,
harnesses and sdk at one version. A reviewer that wrote none of it read two rounds. The first
found two blockers: the architecture table's count of harnesses exports that engine never imports
went from 11 to 15, and CONTRIBUTING published every package by hand. The implementer fixed both
by rewriting the commits, and the second round found none.

`pnpm test` passed on 5113a1d3: the architecture test 14 of 14, sdk 13, harnesses 368, view 512,
engine 443 and cli 96, with the pack test skipped. The pack test, run with `SOUS_PACK=1`, passed 5
of 5 on the same code before its rebase, which brought in only lines of this file.

### Slice 6

The brief asks for the final scenario again after the switch, since the first pass ran before the
old code was deleted. A QA agent that wrote none of the code copied slice 5's script to
`docs/proof/steps/slice-6/scenario.sh` and ran it on 5113a1d3, with the same steps, tickets and
models: decide on sonnet at low effort, every other step on haiku at low effort. The copy renames
`sous2` to `sous`, its MCP server and tools, and adds checks. It removes none.
`from-slice-5.diff` shows each change. It passed all seven gates on macOS and on Linux, with 144
checks on each, on its first full try.

| Gate | macOS | Linux | Checks on each |
| --- | --- | --- | --- |
| 1. The shipped ticket workflow, as `sous init` wrote it, on a real repository | Passed | Passed | 69 |
| 2. Two runs at once | Passed | Passed | 2 |
| 3. A run killed and resumed ends done | Passed | Passed | 13 |
| 4. A run reaches a cap and blocks | Passed | Passed | 10 |
| 5. An agent edits its handoff script and the handoff still fails | Passed | Passed | 13 |
| 6. The result arrives with its artifacts | Passed | Passed | 21 |
| 7. An outside agent drives a run through the MCP server | Passed | Passed | 16 |

Rerun with `bash docs/proof/steps/slice-6/scenario.sh` on macOS, and with
`bash docs/proof/steps/slice-6/linux/run.sh` for Linux. The logs are `scenario-macos.log` and
`scenario-linux.log`, and the runs' files are in `scenario-macos/` and `scenario-linux/`.

Gate 1 has ten checks more than slice 5. They check decision 127: each of run A's ten agent
entries ran in `bypassPermissions`. sous's transcript holds no line with the mode, so the check
reads `permissionMode` from Claude Code's own session file. The check before the install that no
`sous` was on the PATH became one after it, that a new shell's `sous` is the installed one, since
the owner's sous 0.2.0 is on the PATH.

On macOS the runs were A 20261212-215048-eaec, B 20261212-215048-e41f, C 20261212-215048-c357
and D 20261212-215049-1340, with E driven by `claude -p`. Runs A and B had agents at work at the
same time in 13 pairs of entries. On Linux, runs A to D started at 20261213-0255. The token
reached the container only through an env file, deleted after, and none of the proof's 519 files
holds it.

The owner's skill links are named `sous` too. The script saved where each one points before the
install, and its exit trap uninstalled sous's copies and put each link back. It then checked each
against the record, and a difference would fail the script. A dry run with no agent turns,
`scenario-macos-no-turn.log`, proved that first. After each full run, the three links pointed
where they did before. Nothing listened on port 4318, and the owner's sous 0.2.0 was not
touched.

The one failed try was the first dry run, `scenario-macos-no-turn-try-1.log`. The script's
`command -v sous` found its own shell function named `sous`, and the check now uses `type -P`.

What the QA found outside the gates:

- `sous skill install` refused the owner's Claude Code place, a link to `~/.claude/skills/sous`,
  which is itself a link to a checkout's skill folder. Install reads one hop of a link, so it
  took the place for something sous did not put there. The script moved it aside before the
  install. Ticket 16, landed at 9fbb06ef, follows the whole chain and replaces only its first
  link. A chain sous cannot read to its end reads as it did before: a stale link when the last
  target it read is a sous skill folder, and something sous did not put there otherwise. It also
  brings back the tests of a direct link, live or broken, and of the refusal, which the switch
  deleted with the old engine's tests and did not carry.
- `sous doctor` says Codex is ready. Codex did not run, since its live proof comes after the
  factory.
- `VERSION` reads 0.2.0 at 5113a1d3. `pnpm release` sets it.

### The README's pictures

Ticket 17 replaced the README's pictures of the old team page with pictures of a real run of the
shipped ticket workflow on the built sous. `docs/proof/steps/screenshots/take.sh` makes a project
in a new empty folder outside the repository, starts its own server on a free port with its own
home, runs the ticket workflow, approves the plan with `sous approve`, and takes six shots in one
pass: Home with the approval waiting, the run page while both reviews run, and the implement
step's panel after the run ends, each in the light and dark themes. It fails when the run does
not end done or a shot fails, and stops its server and the run when it exits. The committed shots
come from run 20261212-221945-a74f, which ended done in 67 seconds, every step on haiku at low
effort and decide on sonnet at low effort. A reviewer that wrote none of it read two rounds and
found no blockers. It opened each shot and found no name, email address, path under the home
folder or token.

The second round also changed the view. A cut `when` on an exit label or a button drops the
punctuation and spaces it ends on before the ellipsis, so it reads "The plan needs changes…" and
not as four dots. `packages/view/test/clip-when.test.ts` failed on the old code and passes now.

What is left:

- The shots show the project's path under Claude Code's scratchpad folder. A retake in a short
  folder, such as `/tmp/sous-shots`, reads better.
- `--set` does not reach a nested workflow, so the wrap-up step ran on the home's defaults.
- The one-line cut in `packages/view/src/run/transcript.tsx` still ends a cut on a period with
  the ellipsis after it.
- take.sh accepts a folder inside the repository typed in another letter case on macOS, calls a
  file given as the folder "not empty", and stops with no message when it finds no `claude`.
