# Dynamic workflows

This describes sous before the step model. `docs/features/steps/DESIGN.md` describes sous now.

This is the design and the build plan for GitHub issue #14. It holds all the build needs: the
goal, the owner's decisions, the open points, the exact texts an agent sees, the record, the
skill, the stages and their tests. Read it in place of the council's files.

The branch is `dynamic-workflows`, made from main at fd059d82 (the 0.2.0 release). Line numbers
point at that commit. A file named without a folder is in `packages/cli/src/`. "Teams DESIGN.md"
means `docs/features/teams/DESIGN.md`, and its decisions are cited by list and number, such as
"step 3 #16".

When this file and the code disagree, check the code, then fix this file. At the end of each
stage, update "State" at the bottom.

## 1. The goal

A lead agent decides the shape of a run while the run goes on:

- how many helpers it starts;
- what each helper is: a plain session, an agent, a saved workflow, or a team it writes for this
  one task;
- which harness, model and effort each helper runs on, and each member of a helper team;
- where each helper works: the starter's folder, or a new git worktree.

Any parent sees the tree below it, one line per run, and reads more only when it asks. Any parent
can message any agent below it. A helper's questions go up to its starter. The person sees each
helper's harness, model, effort and the lead's reason on the page. The skill tells an agent which
shape to pick.

"Any parent" means a person's own session, a lead member of a run, and a helper that starts
helpers of its own. They all get the same abilities, the same way.

Out of scope:

- The person picking the size of the team at the start.
- Changing the members or routes of a workflow that is running. A lead stops it and starts
  another.
- Helpers talking outside their routes. Separate helpers report to their starter only. Agents
  that must talk to each other are started as one team with routes.
- Limits on the number of helpers, their depth or their cost.
- Isolation beyond git worktrees, such as ports or databases.
- Interrupting an agent in the middle of a step.

The principles the design follows:

1. Give agents a few simple tools with a clear contract. Leave judgment to the skill and the
   workflow's brief. Add no machinery that an instruction can replace.
2. Argue for each new concept, tool, flag or file format. Reuse comes first.
3. One rule for all parents.
4. Keep the three packages apart. The architecture test holds them.
5. Never remove an agent's shell or tools. A design may restrict only which sous actions a member
   may take.
6. The simplest design that is robust and fast.

## 2. Decided

The owner made these calls. Don't reopen them during the build.

- **Who answers a helper's question** (2026-12-08). The lead answers what it knows and passes the
  rest to the person. The person can also answer any helper directly.
- **Names** (2026-12-08). The settings key is `harness`. The discovery command is `sous catalog`.
- **`why` on `start`** (2026-12-08). Optional. The skill asks for it.
- **Tell** (2026-12-08). One rule for every sender. Each `sous tell` reaches a running turn at
  its next step, as the person's does today.
- **A team on the fly is a workflow file.** No other format.
- **Isolation is git worktrees only.** Today's defaults stay: `sous run` gets a new worktree, and
  a helper shares its starter's folder. Both can ask for the other with one word.
- **Messages queue.** Nothing interrupts an agent in the middle of a step.
- **No limits** on helpers, depth or cost for now.
- **The page shows** each helper's harness, model and settings.
- **The skill says** when to use each shape.

Three proposals of the council reached the same core on their own, and both judges kept it:

- No new tool. `start` gains a few inputs.
- A team on the fly is a workflow file outside the saved folders, started by its path.
- Seeing, messaging and stopping are `sous` commands on a run id, the same for every parent.
- A helper's question goes to the member that started it.

## 3. Open points

Each point has a default, and the build follows it unless the owner says otherwise. Each names
the stage it touches.

1. **The model check.** At the call (default), or after the helper's first turn fails. At the
   call, the lead gets a tool error with the list and retries, and no failed helper is left in
   the tree. The cost is that `start` becomes async and reads the program's list, and the check
   can refuse a hidden model that works. After the failure, sous checks nothing and step 2 #12
   stays, but a failed helper stays on the page and the retry is named `-2`. Stage 2.
2. **May a member tell and stop any run, or only the runs below it?** Default: no check. The
   `sous:` line stays the one limit. A check on the tree is small to add later. Stage 5.
3. **A helper keeps its starter's hands-off.** Default: keep it. Under the handoff order of 5.5 a
   helper's question goes to its starter before hands-off is read, so the flag changes no
   question in a helper run. It marks the helper hands-off on the page and passes down to the
   helper's own helpers. Stage 5.
4. **The tree: a flag, or the default view.** Default: `sous status --tree <run>` is a flag, and
   `sous status <run>` stays as it is. Stage 8.
5. **A route command in a team on the fly.** Teams DESIGN.md:187-189 promises that sous asks the
   person once for a workflow whose commands an agent wrote or changed. No code asks today. A
   route command gets `.sous/secrets.env` (env.ts:39-43), and a member's shell can read that file
   anyway. Default: change the promise to match the code, and build no approval. Stage 1, as a
   doc change.
6. **A stop of one helper tells its starter.** Default: yes, and the helper stops counting as
   pending. This changes step 3 #16 and #17. Stage 7.
7. **`sous wait` exits 3 for a question anywhere in the tree**, also while the run runs. Default:
   yes. This changes step 3 #18. Stage 5.
8. **"Ready" versus logged in.** `sous catalog` calls a harness ready when its program is found,
   its version is supported and it lists its models. If a logged-out program still lists its
   models, "ready" means less than "logged in", and the `harnesses` package would need a login
   check that calls no model. Default: keep "ready" as defined. Stage 11 tests a logged-out
   program on each harness, and a new `harnesses` method needs the owner's OK. Stages 4 and 11.

   Stage 11's record, on 2026-12-10, on a temporary HOME with an empty `CLAUDE_CONFIG_DIR` and
   `CODEX_HOME` and no login:

   - Claude Code 2.1.341. `claude --version` prints `2.1.341 (Claude Code)`. `claude auth status`
     prints `"loggedIn": false` and exits 1. A turn (`claude -p ... --model haiku`) prints
     `Not logged in · Please run /login` and exits 1. The Claude Agent SDK's `supportedModels()`,
     which sous calls (harnesses/src/claude/index.ts:50), still lists the models: default, opus,
     fable, sonnet and haiku.
   - Codex 0.169.0. `codex --version` prints `codex-cli 0.169.0`. `codex login status` prints
     `Not logged in` and exits 1. `codex debug models` lists 12 models. A turn (`codex exec -m
     gpt-6-luna`) retries five times over a WebSocket and five over HTTPS, then prints
     `unexpected status 401 Unauthorized: Missing bearer or basic authentication` and exits 1,
     after about 20 seconds.
   - `sous catalog` shows both harnesses as `ready`, with their versions, models and efforts, and
     exits 0. `sous catalog --json` gives `"state": "ready"` for both.
   - `sous run` then fails at the first turn. On Claude Code it says `agent: Not logged in ·
     Please run /login (auth)`. On Codex it says `agent: unexpected status 401 Unauthorized: ...
     (failed)`, so sous does not read Codex's 401 as a login problem.

   So "ready" means less than "logged in" on both programs. Each has a status command that calls
   no model (`claude auth status`, `codex login status`), and a check on it would be a new
   `harnesses` method. None was added, since that needs the owner's OK. Section 14 has the risk.

## 4. The design in ten lines

1. A helper stays what it is today: a run with a parent. A lead shapes its run by calling `start`.
2. `start` gains four inputs: `inputs`, `set`, `place` and `why`. Its `name` may be a file path.
3. That path is the team on the fly. The helper's record keeps the team, so resume reads no file.
4. Members keep two tools, `handoff` and `start`. All else is a `sous` command on a run id.
5. A helper's person is its starter. Its questions go there, and the starter answers by `sous tell`.
6. Every `sous tell` reaches a running turn at its next step, whoever sends it. Nothing is stopped.
7. `sous catalog` lists harnesses, models, workflows and agents. A wrong pick gets the choices back.
8. One word sets the place: `--place folder` for a person, `place: "worktree"` for a lead.
9. Each result, failure, stop and question reaches the lead as a message, with one line of state.
10. `sous status --tree <run>` prints a line per run. A lead takes work with `git merge sous/<id>`.

## 5. The contract an agent sees

### 5.1 Tool or shell

A member's two tools are the two acts that only the worker can do inside a turn. `handoff` passes
the work on. `start` makes a run that reports back to this member. Every other act is on a run
that already exists, and a run is the same thing for every parent. A person's own session has no
sous tools, since only the loop opens a session with the endpoint (loop.ts:243-246), so what
every parent can do must be a command.

| The act | A member of a run | A person's own session |
| --- | --- | --- |
| Start something | the tool `start` | `sous run`, with the same words |
| Pass the work on, ask, finish | the tool `handoff` | it is in no run |
| Find what the machine has | `sous catalog` | the same |
| See the tree | `sous status --tree <run>` | the same |
| Read one run's messages | `sous log <run>` | the same |
| Message an agent below | `sous tell <run> [member] "<text>"` | the same |
| Stop a helper | `sous stop <run>` | the same |
| Get results and questions | messages from the helper | `sous wait <run>` |

`sous run` from a member's shell stays a run of its own with no parent. The scout example depends
on that, since its runs must outlive the member.

### 5.2 The tool `start`

`handoff` keeps its description and inputs (endpoint.ts:46-59). `start` (endpoint.ts:61-74)
becomes:

```text
description:
  Start a helper: a plain session, an agent, a saved workflow, or a workflow file you wrote for
  this task. It answers at once with the helper's name and run id, and the helper works on its
  own meanwhile. Its result, its failure and its questions come to you as messages from it. To
  wait for them, end your turn without a handoff. Your next turn starts when one comes. A
  handoff to done stops the helpers that still work.
```

The input schema, with each description as the agent reads it:

```json
{
  "type": "object",
  "properties": {
    "name": { "type": "string", "description": "A saved workflow, an agent, the path of a workflow file that ends in .md, or a name of your choosing for a plain session." },
    "prompt": { "type": "string", "description": "The helper's task, with all it needs to know and what to send back. A workflow gets it after its brief, and may go without." },
    "inputs": { "type": "object", "additionalProperties": { "type": "string" }, "description": "A workflow's inputs, such as {\"ticket\": \"TK-142\"}." },
    "set": { "type": "array", "items": { "type": "string" }, "description": "Settings, each as <member>.<key>=<value>, or <key>=<value> for a helper of one member. The keys are model, effort and harness, and harness is claude or codex. sous catalog lists the models and efforts each harness offers." },
    "place": { "type": "string", "enum": ["worktree", "folder"], "description": "worktree gives the helper a new git worktree and branch made from your last commit. folder is your own folder. Left out, the helper shares your folder unless its workflow says worktree." },
    "why": { "type": "string", "description": "One line for the person: why this helper, and why this shape." }
  },
  "required": ["name"],
  "additionalProperties": false
}
```

sous checks each input itself, and does not count on the program to apply the schema.

What `name` stands for keeps today's order: a saved workflow, then an agent, then a plain session
(helpers.ts:37-47, step 3 #12). sous looks for a saved workflow in the starter's project, then in
the home (helpers.ts:62, workflow.ts:424-432). A name that ends in `.md` is a path, as `sous run`
reads it (workflow.ts:425-428). `start` makes a relative path absolute from the member's folder
before it loads the file, since `findWorkflow` resolves from the process's folder, which for the
worker is the project folder. The helper is named after the file's `name` key, or the file's name
without `.md` (workflow.ts:393), then numbered as today when the name is taken (helpers.ts:74-75).
That name takes letters, digits, dashes and underscores, as every helper's name does (teams
DESIGN.md step 3 #13), and a file that gives another one does not start.

`prompt` is required for a plain session and an agent, and optional for a workflow, saved or by
path. Today both are required (helpers.ts:56).

`inputs` goes to `loadWorkflow` in place of today's `{}` (helpers.ts:38), so a required input,
a default and an unknown name work as they do for `sous run`.

The record keeps the team, the brief, the inputs, the place and the workflow's name and file
(store.ts:55-97). Resume reads the record and never the file, so the lead may delete the file once
`start` has answered.

#### The replies to a call that worked

One sentence of facts, then today's last two sentences (words.ts:97-100). Model names here and
below are examples. `sous catalog` prints the real ones.

```text
Started the helper p-codex, run 20261208-141532-e5f6: a plain session on Codex, gpt-6, high,
since no workflow or agent is named p-codex. It shares your folder /Users/a/shop. Its result
comes to you as a message from p-codex. Go on with your work, or end your turn without a handoff
to wait for the result.

Started the helper implementer-2, run 20261208-150212-b7c1: the agent implementer on Claude Code,
sonnet. It works in /Users/a/.sous/worktrees/20261208-150212-b7c1 on the branch
sous/20261208-150212-b7c1, made from your last commit. Your uncommitted changes are not in it.
Its result comes to you as a message from implementer-2. Go on with your work, or end your turn
without a handoff to wait for the result.

Started the helper ticket, run 20261208-151000-c2d3: the workflow ticket with 3 members,
implementer (Claude Code, sonnet), reviewer (Codex) and verifier (Claude Code). It shares your
folder /Users/a/shop. Its result comes to you as a message from ticket. Go on with your work, or
end your turn without a handoff to wait for the result.

Started the helper fix-loop, run 20261208-151500-d4e5: the workflow file
/var/folders/x/T/tmp.k2/fix-loop.md with 2 members, builder (Claude Code, opus) and reviewer
(Codex, gpt-6-luna). It shares your folder /Users/a/shop. Its result comes to you as a message
from fix-loop. Go on with your work, or end your turn without a handoff to wait for the result.
```

The words "since no workflow or agent is named" are in every reply for a plain session. A lead
that misspelled an agent's name reads them and stops the helper. Each member is shown as
`(<harness>[, <model>][, <effort>])`, with only what is set.

#### The refusals

Each has `isError` set, as today's have (endpoint.ts:166). Each starts nothing and leaves no run.
A text that runs over a line here is one line.

```text
Name the helper in `name`, with letters, digits, dashes and underscores, or give the path of a
workflow file that ends in .md. A plain session or an agent also needs its task in `prompt`.

start has no input model. Its inputs are name, prompt, set, inputs, place and why. Put a model in
set, as "model=<name>".

There is no workflow file /tmp/t/fix-loop.md.

The helper fix-loop did not start: /tmp/t/fix-loop.md: reviewer hands to bulider, which is not a
member. Members: builder, reviewer. Every member may also hand to person and done.

The helper ticket did not start: /Users/a/shop/.sous/workflows/ticket.md: The input ticket is
required. Give it as --ticket <value>. In start, give it in inputs.

The helper ticket did not start: /Users/a/shop/.sous/workflows/ticket.md: ticket has no input
tikcet. Its inputs: ticket, test.

reader is no workflow, so it takes no inputs. The workflows are: build-ticket, ticket.

`place` takes worktree or folder.

place: worktree needs a git repository with a commit, and /Users/a/notes is in none. Leave
`place` out to share the folder.
```

The "has no input" text is for any unknown input. The sentence after "Its inputs are ..." is
there only when the key is `model`, `effort` or `harness`. The fourth to sixth texts carry the
problems `sous check` names (workflow.ts:295-299, 408, 413) behind today's "did not start"
(words.ts:106). The fifth adds its last sentence. Four of today's refusals stay as they are
(words.ts:101-103, 105). The texts of `set` are in 5.3.

### 5.3 Settings

A starter can set `model`, `effort` and `harness` for any member of what it starts, and `place`
and a workflow's `inputs` for the run. A helper keeps its starter's `--hands-off` and
`--env-file`, as today (helpers.ts:92, 94).

One grammar serves `set` on `start`, and `--set` on `sous run` and `sous resume`:

```text
[<member>.]<key>=<value>        read with /^(?:([^.=]+)\.)?([^.=]+)=(.+)$/
```

A value may hold dots, as model names do. Today's form, `<member>.<key>=<value>` (main.ts:151),
reads the same. The form with no member works for a run or helper of one member. Today a person
must know that the one member of a prompt run is named `agent` (workflow.ts:126-128).

What wins, the last one first: the starter's `set`, the member's lines in the workflow file, the
agent file. This is today's order for `--set` (loop.ts:297-298, main.ts:164-166).

`harness` is new in two places:

- In `set` and `--set`, for a member with no agent file. An agent runs on its file's harness
  (agents.ts:150-158).
- As a member key in a workflow file, `harness: codex`. `sous check` names a `harness` line on a
  member that has an agent file as a problem, and a value other than `claude` or `codex`.

A plain session runs on Claude Code today (agents.ts:158). The member's `harness` decides the
program of its resolved agent, `agents[name].program`, which the loop, the worker and `sous join`
already read (loop.ts:112, worker.ts:57, main.ts:537).

sous checks what a starter sets at the call, before any run exists. It reads `harness` first,
then checks `model` and `effort` against that harness. For `start` the check runs before the
helper is added to its starter's list (helpers.ts:66-77), so a refusal leaves nothing behind.

The model check (open point 1):

- The list is the harness's own, from `Harness.models` (`packages/harnesses/src/types.ts:286-287`),
  which calls no model (`packages/harnesses/src/claude/index.ts:33-48`, `codex/index.ts:35-49`).
- `startTool` and `startHelper` become async, and each worker caches each program's list for its
  life. `settle` (runs.ts:122-123) stays synchronous.
- On Claude Code, a name that starts with `claude-` passes, since a full model id works there.
- A list sous cannot read skips the check.
- Codex lists no hidden model (codex/index.ts:41 asks with `includeHidden: false`), so a hidden
  model is refused. The way out is a `model` line in an agent or workflow file, which sous does
  not check.
- The check covers `set` and `--set` only.

The texts. For `--set`, the first word is `--set` and "the helper" reads "the run".

```text
set builder=opus: write it as [<member>.]<key>=<value>, where the key is model, effort or harness.
set reviwer.model=opus: the helper has no member reviwer. Its members: builder, reviewer.
set model=opus: the helper has 2 members, so name one, such as builder.model=opus. Its members:
  builder, reviewer.
set builder.temperature=1: temperature is not a setting. Set model, effort or harness.
set model=gpt-5: Codex has no model gpt-5. It lists: gpt-6, gpt-6-luna.
set effort=max: Codex has no effort max. It takes none, minimal, low, medium, high, xhigh.
set harness=gemini: there is no harness gemini. The harnesses are claude and codex.
set harness=codex: Codex is not ready on this machine: Codex is not installed: no codex program
  on PATH or in ... Ready: claude.
set reviewer.harness=codex: reviewer is the agent file /Users/a/shop/.claude/agents/reviewer.md,
  which runs on Claude Code. Only a member with no agent file takes a harness.
--set agent.harness=codex: a session cannot move to another program, so sous resume takes model
  and effort only.
```

The effort text is today's but for its first word (main.ts:158). The last text is for
`sous resume` only.

### 5.4 What a helper sends its starter

Each is a message from the helper's name to the member that started it, as today
(helpers.ts:147-148). The message text stays the helper's own words, so the prompt is the
helper's result as written (`packages/cli/test/helper-runs.test.ts:52`).

What sous adds goes in the turn's note, before the sentence that ends the note today, "The
message below is from p-opus." (words.ts:159). The note must still end with that sentence, and an
earlier message must keep its header `An earlier message to you, from p-opus:` with its colon and
blank line. Live story 12 finds a helper's message by these two texts
(`packages/cli/test/live/team.ts:20-24`).

| What happened | The message text | What the note says before "The message below is from <name>." |
| --- | --- | --- |
| The helper handed to done | its result | `The helper <name>, run <id>, is done.` |
| The same, from a worktree | its result | and `It worked on the branch sous/<id> in <folder>.` |
| The helper failed | `The helper <name> failed: <reason>`, as today | `The helper <name>, run <id>, failed.` |
| The helper asks | its question | the question note below |
| The helper was stopped alone | `The helper <name> was stopped before it sent a result.` | `The helper <name>, run <id>, is stopped. sous resume <id> lets it go on.` |

The note is derived when the turn starts, from the message and the helper's record. Nothing is
stored for it (section 7). The sentence about the run says what is true when the turn starts. A
helper that was resumed after its failure or stop gets `The helper <name>, run <id>, works
again.`

When the helper ended with a message from this starter unread, the note adds
`It ended before it read your message: "<the first 200 characters>"`. No handoff is refused.

The last of sous's sentences is one count line for the member whose turn it is:

```text
2 of your 3 helpers still work: p-sonnet, p-codex.
1 of your 3 helpers still works: p-codex.
Your one helper still works: migrator.
No helper of yours still works.
```

A helper whose question waits for this member adds `migrator waits for your answer.` to the count.
"Your helpers" are the ones this member started in this run. "Still work" means pending, as
`pendingHelpers` counts it (section 5.6). A whole note, with one message:

```text
The helper p-sonnet, run H2, is done. 2 of your 3 helpers still work: p-opus, p-codex. The
message below is from p-sonnet.
```

The question note:

```text
The helper migrator, run 20261208-161200-d4e5, asks the question below and waits for your
answer. Answer with: sous tell 20261208-161200-d4e5 "<answer>". If only the person can answer,
ask them with handoff, then pass the answer on.
```

When the helper has more than one member, the command names the member that asks:
`sous tell <id> migrator "<answer>"`. When the starter's run is hands-off, the last sentence
reads: `Nobody else answers in this run, so decide, write what you assumed in the notes, and
answer.`

Earlier messages in the same turn keep their place in the note (words.ts:154-160), each in a part
of its own. sous's sentences for an earlier message go first in its part, then a blank line, then
today's header and the message:

```text
The helper p-sonnet, run H2, is done.

An earlier message to you, from p-sonnet:

proposals/sonnet.md. ...
```

The count line comes once, in the last part.

### 5.5 Questions up

The handoff order for a handoff to `person` (loop.ts:426-435) becomes:

1. A route with `approval: true` waits for the person, in any run, hands-off or not.
2. Else, in a run with a parent, the question goes to the member that started the run.
3. Else the overseer answers, when the run has one.
4. Else, in a hands-off run, nobody answers: "Nobody is available. ..." (words.ts:14).
5. Else the question waits for the person.

The new step goes in the handoff code after the approval line and before the overseer line
(loop.ts:428-434). A helper run gets no overseer of its own (today helpers.ts:83, 93). Its
questions go up one starter at a time. When the starter's run has an overseer, a helper's
question still goes to the starter member, and the overseer answers that member's own questions,
as today, when it passes one on.

Today a helper's question gets one of three replies: the overseer's (words.ts:86), since a helper
inherits its starter's overseer; the nobody refusal in a hands-off run (loop.ts:431-434); or
`Handed to the person, who will read your message.` (words.ts:81). For a helper whose route needs
no approval, all three give way to this reply:

```text
Handed to lead, which started this run and answers in the person's place. End your turn now. The
answer comes as your next prompt.
```

The question stays in the helper's thread as a question to the person, and the helper's run waits
as a run that asks waits today (worker.ts:124-131). The person can still answer it from the page
or with `sous tell`.

The starter's worker sends each new question on, once. It already reads each helper's record on
every pass of its loop (loop.ts:160), which becomes:

```ts
if (deliverHelpers(run) || forwardQuestions(run)) continue;
```

`forwardQuestions` in helpers.ts, for each direct helper of the run:

- It takes the helper's unread messages to the person that are not approvals and have a seq above
  `asked`.
- For each, under the starter's lock, it appends a message from the helper's name to the member
  that started it, with the question's text and `by` set to `{ run: <helper id>, member: <the
  member that asks> }`. It sets `asked` to the question's seq under the same lock, right after
  the append, as `delivered` is set (helpers.ts:144-150). A worker killed after the save sends the
  question no more. One killed between the append and the save sends it again when it comes back,
  as `deliverHelpers` can send an ending twice. The other order would lose the question.
- When the starter's run is hands-off, it also writes a `nobody` line in the starter's thread
  (store.ts:469-471), with `starter` set to the member that answers, so the run's result ends
  with the notes file (loop.ts:157).
- It gives true when it sent one.

A question the person answered first is read, so it is never sent on.

The starter gets the question whatever it was doing. A starter that handed off earlier gets a
turn for it, since a member works when a message waits for it (loop.ts:178-182). A forwarded
question comes from a helper's name and not from the person, so it is not steered into a running
turn (loop.ts:209). It waits for the starter's next turn.

When the starter's run is stopped, the stop has stopped the helper too (helpers.ts:181-184), and a
resume brings both back with the question still open. When the starter's run has ended, sous has
stopped the helper (worker.ts:115). After `sous resume <helper>` while its starter is stopped, the
question waits for the starter's resume, or for the person.

The system words of a helper member change in three places (words.ts:43-54):

- The line for `person`, when the route needs no approval:
  `- person, to ask. In this helper run your question goes to lead, which started it.`
- The line on `done`: `A handoff to done ends this helper run, and its message goes to lead,
  which started it, as the result. Send your result that way and not to person, since after a
  handoff to person you wait for an answer.`
- A helper in its own worktree gets one more line: `You work in a worktree of your own, on the
  branch sous/<id>. Commit your work there before you hand to done, since lead takes it from the
  branch.`

The helper sentence in every member's system words (words.ts:50-54) becomes:

```text
For a side task, start a helper with the tool mcp__sous__start(name, prompt). name is a saved
workflow, an agent, the path of a workflow file, or a name of your choosing for a plain session.
The tool answers at once with the helper's name and run id. The helper's result and its
questions come to you as messages from it. To wait for them, end your turn without a handoff.
Your next turn starts when one comes. A handoff to person asks a question, so don't use it to
wait. A handoff to done stops every helper that still works, so hand to done only once you have
the results you need, or to stop the rest on purpose. `sous status --tree <this run's id>` lists
your helpers, and the sous skill says how to choose and lead them.
```

The sentence on `done` comes only for a member with a route to `done`. Such a member, when it
may start helpers, also reads a last line of its own: `Call handoff once, when your part is done
and no helper of yours still works or you mean to stop the rest, then end your turn.` The last
clause keeps the early stop that the helper sentence allows, such as when the first good result
wins. Every other member keeps `Call handoff once, when your part is done, then end your turn.`

A member on Codex that may start helpers reads one more line after the helper sentence:
`Codex's tools for its own agents, such as wait_agent, do not see sous helpers. To wait for a
helper, end your turn.` Codex gives each session tools for agents of its own, and a lead on Codex
that waits with `wait_agent` holds its turn, so a helper's message never starts its next one.

### 5.6 The wait rule

`pendingHelpers` (helpers.ts:126-133) keeps its meaning, with one change from 5.8: a helper
stopped alone is not pending once its stop went to its starter. A helper whose run is gone, such
as a discarded one, counts for none.

- A helper that waits for its starter's answer stays pending, so the starter's run stays running
  and its worker stays alive (step 3 #17, #18).
- The starter gets one turn per forwarded question, then waits again with `waits` set
  (loop.ts:274-279), as it waits for any pending helper.
- So its run never fails with "No member has a message to work on" (worker.ts:131) while a helper
  below it waits.
- The starter's `sous tell` writes into the helper's thread and starts the helper's worker, since
  the helper's run waits (main.ts:431).

### 5.7 Messages down

`sous tell <run> [member] "<text>"` exists (main.ts:439-457). One rule holds for every sender:
the person, a lead, or any member.

- **A tell reaches a running turn at its next step.** sous does this today for each message from
  the person, on both programs (loop.ts:205-220). The call the agent is making finishes first, so
  nothing is stopped. A steer that fails leaves the message unread, and the next turn carries it.
- **A tell to an agent between turns is its next prompt.** Messages queue in order.
- **A tell to a stopped run waits for its resume.** A tell to a run that is done is refused, as
  today.

A member's tell writes its message as from the person, as every tell does today
(main.ts:427-428), so it already steers. Only `by` is new. sous knows the sender from
`SOUS_MEMBER` and `SOUS_RUN_ID` (loop.ts:272), read through `home.ts` as the `sous:` line reads
them (limits.ts:23-33). A tell from the person's own session has no `by`.

A member's tell differs from the person's in three ways:

- The message records its sender in `by`.
- The receiver sees who sent it. In the note: `The message below is from lead, which started this
  run.`, or `The message below is from lead of run <id>.` when the sender is not the receiver's
  starter. No test reads this sentence for a message from the person, since no message has `by`
  today. A steered message has no note today, since `steer` sends the text alone (loop.ts:211),
  so a steered message with `by` is sent with that sentence and a blank line before its text.
- It answers the receiver's question, as a tell does today (main.ts:430), but never an approval.
  `answer()` (main.ts:391-398) marks every unread message from the receiver to the person as
  read, approvals included, so `send` checks for an approval first and writes nothing when it
  finds one. A member's tell to a member that waits for an approval is refused, with exit 1:

  ```text
  sous: Run 20261208-161200-d4e5: migrator waits for the person's approval, which only the person
  gives. Tell it after the person answers.
  ```

What a tell prints stays today's text:

```text
Sent to migrator.
Sent to migrator. Run 20261208-161200-d4e5 is stopped, so the message waits for sous resume
20261208-161200-d4e5.
sous: Run 20261208-161200-d4e5 is done, so no member reads a message to it.          (exit 1)
sous: Run 20261208-161200-d4e5 has no member bulider. Its members: builder, reviewer. (exit 2)
sous: There is no run 20261208-161200-d4e6. sous status lists the runs.               (exit 2)
```

Handoffs keep their rule. A handoff's message waits for the receiver's next turn, since a handoff
ends the sender's part and is no nudge.

### 5.8 The commands

**`sous catalog [--json]`**, new. It reads the machine and calls no model.

```text
harnesses
  claude  ready    Claude Code 2.1.330   models: default, sonnet, opus, haiku
                                         efforts: low, medium, high, xhigh, max
  codex   missing  Codex is not installed: no codex program on PATH or in ...
workflows
  ticket        project  inputs: ticket (required), test   members: implementer, reviewer, verifier
                Implement a ticket, with tests that must pass and a fresh review
agents
  implementer   claude  sonnet  project  Writes the change and its tests
  reviewer      codex           home     Reads a diff and names blockers
```

- A harness is ready when its program is found, its version is one the adapter supports, and it
  lists its models: `Harness.find`, `version` and `models`
  (`packages/harnesses/src/types.ts:283-287`). A harness that is not ready shows its problem.
- The workflows and agents are the files `sous run` and `start` would use, each name once, with
  the file that wins. For a workflow that is the project's, then the home's (workflow.ts:424-432).
  For an agent it is `resolveAgent`'s order (agents.ts:146-159): the project's `.claude/agents`,
  the home's Claude folders, the project's `.codex/agents`, then the home's. So a home Claude
  agent wins over a project Codex agent of the same name. The project is the run's project in a
  member's shell (`SOUS_RUN_ID`), and the current folder's otherwise.
- The command reads the files as `sous run` does. `agentsOf` reads the agent files of the project
  and the home, and `agentFor` picks the agent a member uses in `resolveAgent`'s order
  (catalog.ts:209-214). `workflowNames` names the workflows, and `findWorkflow` gives the file
  each name loads (workflow.ts). The command adds the harnesses. Its code goes in catalog.ts,
  which has 690 lines of the 850 a file may have, and the file's row in the Inside table
  (`packages/cli/README.md:77`) names the command.
- It starts both programs to read their models, so it takes a few seconds. The skill says so.
  `sous catalog --help` prints the whole help, as every command's `--help` does (main.ts:836).
- `--json` prints `{ harnesses, workflows, agents }`. A harness has `name`, `state`, `version`,
  `problem`, `models` and `efforts`. A workflow has `name`, `scope`, `file`, `description`,
  `inputs` (each with `name`, `required`, `default`) and `members`. An agent has `name`,
  `harness`, `model`, `scope`, `file` and `description`.
- `catalog` joins the word list of the `sous:` line (workflow.ts:100-118).

**`sous status --tree <run> [--json]`**, new flag. Plain `sous status` already lists every run on
the machine, each tree indented two spaces per level (main.ts:666-670, show.ts:110-118), and
`sous status <run>` prints one run's thread with its helpers one level deep. `--tree <run>` prints
only the tree of that run, at every depth, with `listLine`'s lines, and adds each member's
harness, model and effort and the worktree mark. No thread:

```text
20261208-100000-aaaa  running      (claude, worktree): Build the cache.
  20261208-141530-a1b2  done         p-opus (claude opus high): The proposal is in proposals/opus.md.
  20261208-141531-c3d4  running      p-sonnet (claude sonnet): Write a proposal for the cache des...
  20261208-141532-e5f6  waiting      p-codex (codex gpt-6 high) asks agent: Which brief...
```

- A helper with more than one member shows `(workflow fix-loop, 2 members)`. A run in its own
  worktree adds `, worktree`. The top run has no name, since no member started it.
- The last part is what today's list line says (show.ts:110-118): the result, the reason, the
  question or the task, cut to 70 characters.
- `--json` prints a JSON array, one object for each run of the tree: `id`, `name`, `starter`,
  `depth`, `status`, `kind`, `members` (each with `harness`, `model`, `effort`), `place`, `branch`,
  `folder`, `why`, `asks` and `says`.
- `sous status <run>` and `sous log <run>` stay as they are, for the detail of one run.

**`sous run --place worktree|folder`**, new flag. It wins over the workflow's `place` line.
Without it, today's defaults hold (main.ts:233, workflow.ts:381). Outside a git repository,
`--place worktree` exits 2:

```text
sous: --place worktree needs a git repository with a commit, and /Users/a/notes is in none. Leave
--place out to work in the folder.
```

With no flag, a run outside a repository still works in the folder (place.ts:52-53).

The `--place` collision. `RUN_FLAGS` (main.ts:89) turns every other `--x` into a workflow input,
so once `place` is a run flag, a workflow input named `place` can never be given. `sous check`,
and the load of a workflow, name an input called `place` as a problem:
`The input place has the name of a sous run flag, so --place cannot give it. Rename it.` The same
already holds today for `wait`, `json`, `team` and the others, and nothing names it. The check
leaves them as they are, since `start` and the page give such an input, and a workflow that has
one today keeps loading.

**`--set`** on `sous run` and `sous resume` takes the grammar and the checks of 5.3. `sous resume
--set` refuses `harness`.

**`sous stop <helper>`** tells the helper's starter (open point 6). When the stopped run has a
parent, the stop command, after `stopTree` returns, takes the starter's lock and, unless the
starter's run is done or failed:

- appends `The helper <name> was stopped before it sent a result.` from the helper's name to the
  member that started it;
- sets the helper's `delivered` to the helper's `endedAt`, in the same locked change.

The page's stop button calls the same function. Its output adds one line:
`Its starter, lead of run <id>, gets a message that it stopped.`

The stop command writes the message, and not the starter's loop, for one reason. A resume of a
tree starts the starter's worker before it resumes the helpers. `resume()` (main.ts:620-642)
calls `resumeOne` on the starter at line 627, which starts its worker at 615, and only then
resumes the helpers (630-640). A loop that
delivered stops would tell the lead that a helper stopped when the same resume is about to bring
it back. Only the stop command knows that the stop was of this helper alone.

Then:

- `pendingHelpers` skips a helper whose run is stopped with `delivered === endedAt`, so the lead
  no longer waits for it.
- A resume of the tree skips the same helper, and every helper below it. It also skips each
  helper below a helper that is done or failed, such as one that its starter's handoff to done
  stopped, since its ending would go to a run that ended (helpers.ts `resumedHelpers`).
- `sous resume <helper>` brings it back. The resume deletes `endedAt` (main.ts:611), so the helper
  is pending again, and its next ending is delivered as any other. When the starter's run waits
  for the person, the resume starts that run's worker too, as a tell does, so the helper's ending,
  its question and a stop of it reach the starter without the person's answer. Then the command
  prints a second line: `Its starter, lead of run <id>, goes on.`
- A stop of the starter's run stops the helpers as today and tells nobody, since `stopTree` stops
  the starter first and waits for its worker (helpers.ts:181-184).
- An interrupted helper stays pending, as today.

**`sous wait <run>`** exits 3 as soon as a question waits for the person anywhere in the run's tree,
also while the run runs (open point 7). Today it waits while a helper is pending (main.ts:360-371,
step 3 #18), so the person's agent would never see a question that a lead passed up while its helper
waits. A question "waits for the person" when it is an unread message to the person that no starter
takes: the top run's own question while one of its helpers has not sent its result back, or an
approval in any helper. A helper that waits for the lead's answer has not sent its result back
either. With no such helper, `sous wait` returns for the run's own question only once the run waits,
as today. The JSON is today's for a run that waits, with `"status": "running"` when the run still
runs, and `"helper": "<id>"` when the question is in a helper. The text adds
`It is in run <helper id>, a helper of run <id>, which still runs.` for a helper's approval.

**`sous check <path>`** checks a team on the fly, as it checks a saved workflow today
(main.ts:173-189), with the new `harness` problems and the input-name problem.

### 5.9 The help

The help must stay at 24 lines of at most 100 columns (commands.test.ts:15-16), and the skill may
name only commands the help lists (skill-command.test.ts:209-217). This text is checked by script:
24 lines, the widest 100.

```text
sous runs a team of agent sessions that hand work to each other, in the background.

  sous run [--team a,b] "<prompt>"     one session, named agent, or a chain: a hands to b, then done
  sous run <workflow> [--input value]  .sous/workflows/<name>.md, then ~/.sous/workflows
    --wait, --json        follow the run and print its result; print { id } as JSON
    --hands-off, --overseer <agent>   nobody answers questions, or that agent does in your place
    --set [<member>.]model|effort|harness=<value>, on run and resume; --place worktree|folder
    --env-file <path>     variables for each turn and route command, read again each time
  sous wait <run> [--timeout N] [--json]   wait for the run to end, N seconds at most
  sous status [run] [--tree] [--json]  runs and helpers, what needs you first, or one run's thread
  sous log <run> [-f]                  the messages in full, -f follows the run
  sous tell <run> [member|a,b] "<text>"   answer a question, or tell members, also mid-turn
  sous approve <run> [member] [--note "<text>"]   approve what waits for you, with a note
  sous join <run> <member>             open the member's session here; it goes on when you leave
  sous stop <run>, sous resume <run>   stop and keep the sessions; go on after a stop or a kill
  sous discard <run>, sous version     delete an ended run, its worktrees and branches; the version
  sous check <workflow|agent> [--input value]   name the file's problems; exit 1 if it has any
  sous catalog [--json]                the harnesses ready here, their models, workflows and agents
  sous serve [--port N] [--no-open]    a page of the runs, to watch, answer and approve them
  sous schedule [on|off <workflow>] [--json]   turn a workflow's schedule on or off, or list them
  sous service install|uninstall|status [--json]   sous serve at login
  sous skill install|uninstall|status [--json]     the skill that tells agents how to drive sous
Members call handoff(to, message) and start(name, prompt, ...) for helpers; sous: limits commands.
wait and run --wait exit 0 done, 1 failed, 2 wrong call, 3 waits for you, 4 stopped, 5 timed out.
```

Against today's (main.ts:46-69): the `--set` line takes the new grammar and `--place`, the status
line gains `[--tree]`, `catalog` gets a line, the Members line names more inputs, and the line on
agent files goes. No test reads that line. The skill keeps the agent folders. The catalog's few
seconds go in the skill, since a command's `--help` prints this whole help (main.ts:836,
commands.test.ts:36-52).

## 6. What the person sees

On the command line:

- `sous run --place folder "<prompt>"` runs in the checkout. `--place worktree` on a workflow that
  says `place: folder` isolates it.
- `sous run "<prompt>" --set harness=codex --set model=gpt-6` works without the member's name.
- `sous catalog` shows what a run can use. `sous status --tree <run>` shows a run's shape.
- `sous wait` returns when a question below waits for the person, and names the run to answer.
- Stopping one helper, from the terminal or the page, tells its starter. Today the starter waits.
- `sous stop`, `resume` and `discard` of a run still go down its helpers (main.ts:620-663, 733-739,
  helpers.ts:181-195). After a stop or a crash, a resume starts each helper's worker from its own
  record, so the tree comes back with the same teams, settings, folders, branches and sessions. A
  helper stopped alone stays stopped.
- The shortest dynamic run is `sous run "<task>"`. Its one member may start helpers, since helpers
  are allowed unless a member says `helpers: false` (workflow.ts:42-43).

On the page:

- A helper's card (`packages/view/src/member/helper-card.tsx`) shows who started it, as today, and
  adds the reason (`why`), what it is (a session, an agent, or a workflow with its members), each
  member's harness, model and effort, and its folder and branch. A helper that works in its
  starter's worktree shows the starter's branch, since its work lands there, and says it is the
  starter's. `HelperRow` (`packages/view/src/api/contract.ts:55-62`) gets these fields.
- A helper's own page has the line `Started by lead in run <id>: <why>`, next to "Started" in the
  run's head (`packages/view/src/pages/run-head.tsx:188-193`).
- A team whose file is outside the workflow folders is labeled "made for this run", and its name
  is not a link, since the workflow page cannot open it (run-head.tsx:90-97 links every workflow
  today).
- A helper that asks its starter shows "Asked lead:" and the question, in place of "Working on its
  task." (helper-card.tsx:12-13).
- "Needs you" (`needsYou`, show.ts:61-63) counts, for a run with a parent, only the approvals that
  wait. A helper's question to its starter is not under it. The box on the helper's page still
  answers it.
- In the thread, a message a member sent with `sous tell` names that member.
- The Start form gets a place choice, "A new worktree" or "This folder", sent as `place` in the
  start request (`packages/view/src/api/contract.ts:187-191`).

A lead's plan before helpers needs nothing new. The plan is a question to the person, so it shows
under "Needs you" with the answer box, and `sous wait` exits 3 with it.

## 7. The record

A helper is a run, so its record already holds its shape: `team`, `agents`, `brief`, `inputs`,
`place`, `folder`, `branch`, `workflow` and `parent` (store.ts:55-97). A team on the fly is in the
helper's record like any team.

Four fields are new:

| Field | Where | What it holds |
| --- | --- | --- |
| `parent.why` | the helper's `RunRecord.parent` (store.ts:92) | the starter's one line, when given |
| `asked` | `Helper`, in the starter's record (store.ts:100-108) | the seq of the helper's last question sent to the starter, so each goes once |
| `by` | `Message` (store.ts:118-136) | `{ run, member }` of the member whose `sous tell` wrote it |
| `harness` | `Member`, in `team` (workflow.ts:31-48) | `claude` or `codex`, from the file or from `set` |

Two things the council proposed are not fields:

- No `dropped` field. A stop of one helper reuses `Helper.delivered` (store.ts:107), which the
  stop command sets to the helper's `endedAt` (5.8).
- No `sous` field on a message. The notes of 5.4 and 5.7 are derived when the turn starts:

| The message | What the note says |
| --- | --- |
| from the person, with `by` | a member's tell: `from lead, which started this run`, or `from lead of run <id>` |
| from a helper's name, with `by` | a forwarded question, with the question note |
| from a helper's name, no `by` | an ending or a stop, with the sentence from the helper's record |
| either of the last two | the count line, once at the end of the turn, from the member's own helpers at that moment |

What a starter set is not kept apart. `set` writes `team.members`, as `--set` does
(main.ts:164-166), and a plain member's harness lands in `agents[name].program`. The record shows
the settings in force, and resume uses them.

## 8. The skill

These are the draft texts for `packages/cli/skill/sous/SKILL.md`. The skill gets no new fenced
`md` block, since `skill-command.test.ts:220-222` reads every such block as a workflow example
and wants exactly two.

The table in "Pick the kind of run" (SKILL.md:16) gets two rows:

```text
| a task whose shape isn't known yet | `sous run "<task>" --json`. The session starts its own helpers. |
| any of these, in the user's checkout and not a new worktree | add `--place folder` |
```

"Steer, stop and look" (SKILL.md:128) gets:

```text
- `sous status --tree <id>` prints one line for the run and for each helper under it. Read it
  before `sous status <id> --json`, which prints the whole record and thread.
- `sous catalog` lists the harnesses that are ready, their models, and the saved workflows and
  agents. It takes a few seconds. `--set model=<name>`, `--set effort=<level>` and
  `--set harness=codex` set a run of one session. A value sous doesn't know is refused, and the
  error lists the valid ones.
```

A new section goes before "If you're a member of a run" (SKILL.md:240):

````text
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
````

"If you're a member of a run" (SKILL.md:240-245) gets one sentence: `If your workflow has a sous:
line, a lead needs status, tell, stop, log and catalog in it.` The frontmatter's description gets
"or a lead that starts its own helpers".

The example `examples/build/.claude/agents/build-lead.md` calls `start` with a name and a prompt
(lines 17, 25 and 32). It stays valid. It gets one line on how to wait for the helpers, and on
answering a ticket helper's question with `sous tell`.

## 9. What stays instructions

| The judgment | Where it lives | Why no code |
| --- | --- | --- |
| How many helpers, and which shape | the skill's table | It depends on the task, and the brief sets no limit |
| A plan and a yes before helpers | a sentence in the workflow's brief: "Before you start helpers, hand your plan to the person and wait for a yes." | A question waits for an answer today, and a hands-off run answers "Nobody is available." (loop.ts:431-434), which is the skip the brief asks for |
| Answer a question or pass it up | the skill, and the question note | Only the lead knows whether its brief settles it |
| Taking one helper's work | `git merge sous/<id>` in the lead's shell | git does it, and `examples/build/scripts/land.sh` shows a lead doing it today. sous gives the branch and the folder |
| Committing before done | one line in a worktree helper's system words | An instruction, placed where no lead can forget it. sous still never commits |
| Short results | the lead's prompt | A cut would be machinery. Stage 11 shows whether a small model needs one |
| Where the team file goes | the skill: a folder from `mktemp -d` | Nothing reads the file after `start` |
| Passing the person's words down, and to whom | the skill | The lead knows which helpers the words change |
| Keeping or cleaning the losers' branches | the skill: leave them | `sous discard` of the run removes each helper's worktree and branch (main.ts:647-661) |
| Not ending while helpers work | the skill, the count in each note, and the last line of a member's system words, which allows a stop on purpose | Ending early is sometimes right, such as when the first good result wins |

## 10. What it adds and what it reuses

| Kind | Count | What |
| --- | --- | --- |
| New tools | 0 | |
| New inputs of `start` | 4 | `inputs`, `set`, `place`, `why`. `name` also takes a path, and `prompt` may be left out for a workflow |
| New commands | 1 | `sous catalog` |
| New flags | 2 | `--place` on `sous run`, `--tree` on `sous status` |
| New keys | 1 | `harness`, a member key in a workflow file and in `set` |
| New record fields | 4 | `parent.why`, `asked`, `by`, `harness` |
| New concepts | 1 | a helper's person is its starter |
| New file formats | 0 | a team on the fly is a workflow file |
| Changes to `harnesses` | 1 | `models()` takes a time limit, and its failure gives what the program printed. No new method |

Why each addition:

- `inputs`. Without it a lead cannot start a saved workflow that has a required input, so the
  skill's first choice, "use the saved one", would fail for the README's own ticket workflow.
- `set`. The goal asks for model, effort and harness per helper and per member.
- `place`. The goal asks for one word.
- `why`. The person sees the reason next to the decision it explains.
- `sous catalog`. The model lists cannot be read from files. An agent could list the workflow and
  agent folders itself, but sous already knows their order and which file wins, and catalog.ts
  already builds the rows for the page.
- `--tree`. Plain `sous status` lists every run on the machine. `sous status <run>` prints the
  whole short thread and lists helpers one level deep (show.ts:94-99), and `--json` prints the
  whole record (show.ts:69-77). A lead needs its own tree at every depth, with the settings, and
  nothing else.
- `harness`. A plain session runs on Claude Code today (agents.ts:158), so a council with one
  Codex proposer needs a way to say so.

What it reuses:

- `start` and its three kinds of helper (helpers.ts:37-47).
- A helper as a run with `parent` and `helpers` (store.ts:89-92).
- A workflow file read from a path (workflow.ts:425-428) and checked by `sous check`
  (main.ts:173-189), with its problems as the refusal (helpers.ts:40).
- `--set`, its grammar and its effort check (main.ts:149-166), and `settle` (runs.ts:122-123).
- The `place` words and the worktree code (workflow.ts:381, place.ts:51-63). A helper's worktree
  is branched from its starter's HEAD today (place.ts:57).
- The question channel: a handoff to the person, its wait and its hands-off answer
  (loop.ts:426-435), and `sous tell` as the answer (main.ts:420-437).
- The delivery of a helper's ending by the starter's worker, once (helpers.ts:139-154), and the
  wait for helpers (loop.ts:274-279).
- The steering of the person's messages into a running turn (loop.ts:205-220).
- The note of a turn and its queue of earlier messages (words.ts:140-161).
- `sous stop`, `resume` and `discard` down the tree (main.ts:620-663, 733-739,
  helpers.ts:181-195).
- The list line of `sous status` (show.ts:110-118) and the tree walk (`helperTree`).
- `Harness.models` (`packages/harnesses/src/types.ts:286-287`), which no code of `cli` calls yet.
- The page's catalog rows, `workflowRows`, `agentRows` and `agentFor` (catalog.ts:209-214,
  467-505), for `sous catalog`.
- The `sous:` line as the one limit on a member's commands (limits.ts:23-42).
- The page's helper card and helper row (`packages/view/src/api/contract.ts:55-62`).

The package boundaries hold. `harnesses` gets no new method. Its `models()` stops a program that
gives no list in its time limit, and a program that fails gives what it printed. `view` gets
fields in its contract and its card. No new file reads `process.env` or the home folder, which stay in `home.ts` and
`command.ts` (`test/architecture.test.mjs:110-122`).

### Amendments to teams DESIGN.md

Each stage that changes a behavior also rewrites the decision that states it, in the same pull
request. The new texts:

- **Lines 187-189** (open point 5). "A run keeps its workflow text from the start. A route's
  command runs with the person's environment and `.sous/secrets.env`, whoever wrote the file.
  sous asks for no approval, since a member's shell can run any command."
- **Step 2 #7.** "Every `sous tell` is steered into a running turn, whoever sends it. A tell from
  a member's shell records its sender in `by`, and the receiver sees who sent it. A handoff's
  message waits for the receiver's next turn, as in step 1."
- **Step 2 #12.** "`--set` writes the team member's model, effort or harness. The form with no
  member sets a run of one member. It checks an effort against the program's list, and a model
  against the list the program gives. A name that starts with `claude-` passes, and a list sous
  cannot read skips the check. `sous resume --set` refuses harness."
- **Step 3 #12.** Replace "its inputs take their defaults, since `start` gives none" with "`start`
  gives its inputs in `inputs`", and add "A name that ends in `.md` is the path of a workflow
  file, from the member's folder."
- **Step 3 #14.** Replace "It keeps its starter's `--hands-off`, overseer and `--env-file`." with
  "It keeps its starter's `--hands-off` and `--env-file`, and gets no overseer. A handoff to the
  person from one of its members goes to the member that started it, unless the route needs
  approval."
- **Step 3 #15.** Add "`place` on `start` wins over the workflow's place."
- **Step 3 #16.** Replace "A stopped helper sends nothing until it is resumed and ends." with "A
  helper stopped alone, by `sous stop <helper>` or the page, sends `The helper <name> was stopped
  before it sent a result.`, which the stop writes. A helper stopped with its starter sends
  nothing until it is resumed and ends."
- **Step 3 #17.** Replace "also while it waits for the person, is stopped or is interrupted" with
  "also while it waits for the person or its starter, is stopped with its starter, or is
  interrupted. A helper stopped alone is not pending once its stop went to its starter."
- **Step 3 #18.** Replace "`sous2 wait` on it goes on waiting until no helper is pending." with
  "`sous wait` on it exits 3 as soon as a question waits for the person anywhere in its tree, and
  otherwise waits until no helper is pending."
- **Step 3 #21.** Add "A resume of the tree skips a helper stopped alone. Only `sous resume
  <helper>` brings it back."
- **Step 3 #22.** Add "`sous status --tree <run>` prints the run and its tree, one line each,
  with each member's harness, model and effort."

## 11. The build stages

The whole build is one pull request, in seven tickets and three slices:

- Slice 1. Ticket 1 holds stages 0 and 1, ticket 2 stages 2 and 3, and ticket 3 stage 4 with the
  parts of stage 9 it shows.
- Slice 2. Ticket 4 holds stage 5 with the card's "Asked lead:", and ticket 5 stages 6, 7 and 8.
- Slice 3. Ticket 6 holds stage 10, and ticket 7 stage 11.

Tests are in `packages/cli/test/` unless a path says otherwise, and each runs on the fake
programs of `test/fakes/` with no credentials. Each test file a stage names is new, unless the
stage says it exists or stays as it is. Each ticket keeps `pnpm test` green, rewrites the docs
it changes (README, `docs/reference.md`, the skill and teams DESIGN.md), and updates "State"
below.

The fakes already list their models (`test/fakes/claude:123-128`, `test/fakes/codex:1186`) and
log each turn's program, model and effort (`packages/cli/test/helpers/world.ts:56-62`).

0. **Make room.** `main.ts` has 850 lines, and the architecture test caps every source file at 850
   (`FILE_LINES`, `test/architecture.test.mjs:174`).
   Move `EFFORTS`, `Setting`, `readSettings` and `applySettings` (main.ts:72-75, 141-166) to a new
   pure file `settings.ts`, with its row in the Inside table of `packages/cli/README.md`
   (`test/architecture.test.mjs:180`). A change to the architecture test's tables goes in a commit
   of its own. Proof: `test/architecture.test.mjs`, with `commands.test.ts` and `resume.test.ts`
   unchanged.
1. **`start` takes `inputs` and a path, and `prompt` is optional for a workflow.** The tool's new
   description and schema, the unknown-input refusal, and the teams DESIGN.md text of open point
   5. Proof: `helper-inputs.test.ts`: a member starts a saved workflow with a required input, and
   a team from a file path in a temp folder; a missing input and an unknown input come back with
   the workflow's inputs; `inputs` on an agent is refused; resume after the file is deleted
   brings the same team back.
2. **Settings.** `set` on `start`, the short form, `harness` in `set` and in a workflow file, the
   model check with its cache, and each text of 5.3. Proof: `settings.test.ts` for the grammar,
   each refusal's text, the `claude-` rule, and a skipped check when a list cannot be read; and
   `helper-settings.test.ts`: a helper's turns run on the program, model and effort its starter
   set, and a model the fake does not list is refused and leaves no run and no helper entry.
3. **Place.** `--place` on `sous run`, `place` on `start`, the Start form's choice, and the input
   name check. Proof: `place-word.test.ts`: `--place folder` works in the project, `place:
   "worktree"` branches from the starter's HEAD, the starter's word wins over the file, a folder
   outside git is refused for both, and `sous check` names an input called `place`.
4. **`sous catalog`.** The command's code goes in catalog.ts and reuses `agentsOf`, `agentFor`,
   `workflowNames` and `findWorkflow`. Proof:
   `catalog-command.test.ts`: it lists both fakes as ready with their models and efforts, a
   missing program with its problem, each workflow and agent once with the file `sous run` would
   use, a home Claude agent over a project Codex agent of the same name, the run's project from a
   member's shell, and the same lists in `--json`. The page's catalog tests stay as they are.
5. **Questions up and messages down.** The handoff order of 5.5, `forwardQuestions`, `asked`, no
   overseer in a helper, the helper's system words, `by`, the steered sentence, the approval
   refusal, `needsYou`, and `sous wait` on the tree. Move the `as` helper of
   `sous-line.test.ts:40` into `test/helpers/world.ts` as `sousAs`, since two test files need it.
   Proof:
   - `helper-questions.test.ts`: a helper's question reaches its starter once, also when the
     worker is killed after each save; the starter's tell answers it and restarts the helper; an
     approval still waits for the person; a question the person answered first is not sent on; a
     hands-off starter's result carries the notes.
   - `tell-by-member.test.ts`: a member's tell steers into a held turn and the steered text names
     its sender; a tell between turns is the next prompt with the note; a tell to a member that
     waits for an approval is refused with exit 1; the person's tell still steers as story 11
     holds.
   - `wait-tree.test.ts`: `sous wait` exits 3 when the top lead asks while its helper is pending,
     and when an approval waits in a helper, with `status` and `helper` in the JSON.
6. **Notes.** The sentences of 5.4, the count line, the late-message note and the earlier
   messages' headers. Proof: `helper-notes.test.ts`: each ending's note has the run id, the
   branch of a worktree helper and the count; a question's note has the command and its
   hands-off variant; a helper that ended with its starter's message unread names it; the prompt
   is the helper's own text; each note still ends with "The message below is from <name>.", and
   an earlier message keeps its header with the colon, as live story 12 reads them
   (`packages/cli/test/live/team.ts:20-24`). `helper-runs.test.ts` stays unchanged.
7. **A stop of one helper.** Proof: `helper-stop-alone.test.ts`: the starter gets the message and
   no longer waits; a resume of the tree leaves the helper stopped; a resume of the helper
   delivers its next ending; a stop of the starter's run tells nobody; a tree resume never sends
   a stop message.
8. **`sous status --tree`.** Proof: `status-tree.test.ts`: one line per run of a tree three deep,
   with the settings, the worktree mark and the question, no thread, and the JSON fields.
9. **The page.** `parent.why`, the kind, the members' settings, "made for this run", "Asked
   lead:", and the place choice. Proof: `api-helpers.test.ts` for the new fields of a helper row,
   `packages/view/test/helper-card.test.tsx` for the card, and a browser story for the Start
   form's place choice. No test covers the card's text today, so the card test starts from
   nothing.
10. **The words and the skill.** The skill's new section and rows, the system words, the help,
    and the line in `build-lead.md`. Proof: `words-helpers.test.ts` for the system words of a
    helper member and of a worktree helper; `commands.test.ts` and `skill-command.test.ts` as
    they are; and `walkthroughs.test.ts`, which plays the three walk-throughs of section 12 on
    the fakes, call by call.
11. **The live gate.** The three walk-throughs on Haiku at low effort and on the lightest Codex
    model, behind `SOUS_LIVE`, as the live stories are. It also proves a `sous tell` from a Codex
    lead inside its sandbox, and what each program does when it is logged out (open point 8).
    Proof: `packages/cli/test/live/walkthroughs.test.ts`, which runs with the live stories'
    command and `SOUS_LIVE=1`, and point 8's record in section 3.

Tests that call `start` today keep working, since `name` and `prompt` stay valid:
`helper-runs.test.ts:22`, `helper-stop.test.ts:17`, `join-page.test.ts:28`,
`page-actions.test.ts:291` and `sous-line-helpers.test.ts:49`.

## 12. Three walk-throughs

Run ids are written R, H1, H2 and H3. Model names are examples of what `sous catalog` prints.

### a. A council

The person ran `sous run "Hold a council on docs/cache.md. Three proposals, then judge."`. The run
R has one member, `agent`, which is the lead.

1. The lead runs `sous catalog` in its shell. It prints:

   ```text
   harnesses
     claude  ready  Claude Code 2.1.330  models: default, sonnet, opus, haiku
                                         efforts: low, medium, high, xhigh, max
     codex   ready  Codex 0.169.2        models: gpt-6, gpt-6-luna
                                         efforts: none, minimal, low, medium, high, xhigh
   workflows
     none
   agents
     none
   ```

2. The lead calls `start`:

   ```json
   {"name": "p-opus", "set": ["model=opus", "effort=high"],
    "why": "Three separate proposers on three models. They don't need each other.",
    "prompt": "Read docs/cache.md. Write your proposal to proposals/opus.md. Change no other file. Hand to done with the path and ten lines."}
   ```

   Reply: `Started the helper p-opus, run H1: a plain session on Claude Code, opus, high, since no
   workflow or agent is named p-opus. It shares your folder /Users/a/.sous/worktrees/R. Its
   result comes to you as a message from p-opus. Go on with your work, or end your turn without a
   handoff to wait for the result.`

3. It calls `start` with `"name": "p-sonnet", "set": ["model=sonnet"]` and the same prompt for
   `proposals/sonnet.md`. Reply: `Started the helper p-sonnet, run H2: a plain session on Claude
   Code, sonnet, since ...`

4. It calls `start` with `"name": "p-codex", "set": ["harness=codex", "model=gpt-5"]`. Reply, an
   error: `set model=gpt-5: Codex has no model gpt-5. It lists: gpt-6, gpt-6-luna.` No run
   exists. It calls again with `"model=gpt-6"`. Reply: `Started the helper p-codex, run H3: a
   plain session on Codex, gpt-6, since ...`

5. The lead ends its turn with no handoff, as its system words say: "To wait for them, end your
   turn without a handoff. Your next turn starts when one comes." sous marks it as waiting for its
   helpers (loop.ts:286-289) and sends no "Continue".

6. H2 hands to done. The lead's next turn has this note and prompt:

   ```text
   The helper p-sonnet, run H2, is done. 2 of your 3 helpers still work: p-opus, p-codex. The
   message below is from p-sonnet.

   proposals/sonnet.md. A write-through cache with one invalidation queue. ...
   ```

   The lead ends its turn again and waits.

7. H1's result comes the same way, with `1 of your 3 helpers still works: p-codex.` Then H3's,
   with `No helper of yours still works.`

8. The lead reads the three files and calls `handoff` with `{"to": "done", "message": "Proposal 2
   wins. ... The three are in proposals/."}`. Reply: `Handed to done: the run ends with your
   message as its result. End your turn now.`

The three shared one folder, since each wrote a file of its own.

### b. Best of three

The lead is `agent` of run R, in the worktree `~/.sous/worktrees/R` on the branch `sous/R`. The
project has an agent file `implementer`.

1. The lead commits what the builders must see: `git add -A && git commit -m "Add the failing
   cache test"`.

2. It calls `start` three times in one turn. The first call:

   ```json
   {"name": "implementer", "place": "worktree", "set": ["model=opus"],
    "why": "Three builders at once on the same files, and I will keep one. So each has a worktree.",
    "prompt": "Make test/cache.test.js pass. Run npm test. Commit on your branch. Hand to done with what you changed, in ten lines."}
   ```

   Reply: `Started the helper implementer, run H1: the agent implementer on Claude Code, opus. It
   works in /Users/a/.sous/worktrees/H1 on the branch sous/H1, made from your last commit. Your
   uncommitted changes are not in it. Its result comes to you as a message from implementer. ...`

   The second and third calls set `model=sonnet` and `effort=high`. Their replies name the
   helpers `implementer-2`, run H2, and `implementer-3`, run H3.

3. The lead ends its turn. Each builder's system words hold the line "Commit your work there
   before you hand to done". Three results come, one per turn. The second:

   ```text
   The helper implementer-2, run H2, is done. It worked on the branch sous/H2 in
   /Users/a/.sous/worktrees/H2. 1 of your 3 helpers still works: implementer-3. The message below
   is from implementer-2.

   Replaced the map with an LRU list in src/cache.js. npm test passes, 41 tests.
   ```

4. With all three in, the lead looks at each from its own folder:

   ```sh
   git log --oneline HEAD..sous/H2
   git -C /Users/a/.sous/worktrees/H2 status --short
   git diff --stat HEAD...sous/H2
   (cd /Users/a/.sous/worktrees/H2 && npm test)
   ```

5. It takes the winner: `git merge --ff-only sous/H2`. The branch `sous/R` now holds H2's
   commits. H1 and H3 keep their worktrees and branches.

6. It calls `handoff` with `{"to": "done", "message": "Took implementer-2 (sous/H2). ... Not
   taken: sous/H1, sous/H3."}`.

When the person runs `sous discard R`, the helpers' worktrees and branches go with the run's
(main.ts:612-631).

### c. A hands-off lead, a question and a new instruction

The person ran `sous run --hands-off "Rename the users table to accounts."`. The lead is `agent`
of run R.

1. The lead calls `start` with `{"name": "migrator", "prompt": "Write and run the migration.
   ...", "why": "One side task. I keep the code changes."}`. Reply: `Started the helper migrator,
   run H1: a plain session on Claude Code, since ...` The lead ends its turn and waits.

2. In the middle of its work, migrator calls `handoff`:

   ```json
   {"to": "person", "message": "The old column still has 12 readers. Drop it now, or keep it for one release?"}
   ```

   Reply: `Handed to agent, which started this run and answers in the person's place. End your
   turn now. The answer comes as your next prompt.` Run H1 waits. H1 stays pending for R, so R's
   worker stays alive.

3. R's worker sends the question on, sets `asked`, and writes a `nobody` line, since R is
   hands-off. The lead's turn has this note and prompt:

   ```text
   The helper migrator, run H1, asks the question below and waits for your answer. Answer with:
   sous tell H1 "<answer>". Nobody else answers in this run, so decide, write what you assumed in
   the notes, and answer. Your one helper still works: migrator. migrator waits for your answer.
   The message below is from migrator.

   The old column still has 12 readers. Drop it now, or keep it for one release?
   ```

4. While that turn runs, the person types `sous tell R "Also keep the v1 API route for one
   release."`. It prints `Sent to agent.` The message goes into the lead's running turn at its
   next step (loop.ts:215-231).

5. The lead decides. It writes "Kept the old column for one release" in the notes file, then runs
   in its shell:

   ```sh
   sous tell H1 "Keep the old column for one release. New from the person: also keep the v1 API route for one release."
   ```

   It prints `Sent to migrator.` H1 waited, so the tell starts its worker (main.ts:427).

6. migrator's next turn has the note `The message below is from agent, which started this run.`
   and the text as its prompt, in the same session. Had migrator been in a turn, the message
   would have reached that turn at its next step, starting with that sentence.

7. The lead ends its turn and waits. migrator hands to done. The lead gets the result with
   `No helper of yours still works.`, finishes its own part, and hands to done. R's result ends
   with the notes, since its thread has a `nobody` line.

In a run with a person, step 3's note ends with "If only the person can answer, ask them with
handoff, then pass the answer on." If the lead asks, its question waits for the person while H1
stays pending, R stays running, and `sous wait R` exits 3 with the lead's question.

## 13. The cost of a lead's context

Tokens are estimates, at about four characters each.

| What enters the lead's context | When | Tokens, about |
| --- | --- | --- |
| The definitions of `handoff` and `start` | once per session | 110 and 340 |
| The helper sentence of the system words, and on Codex the line on `wait_agent` | once per session | 180, and 30 on Codex |
| The last line's clause on helpers, and in a lead that is itself a helper the sentence "Send your result that way and not to person, since after a handoff to person you wait for an answer." | once per session | 15, and 25 in a helper |
| The skill's section "Lead with helpers", when the lead loads it | once | 1,250 |
| `sous catalog` | once | 300 to 800 |
| Ten `start` calls, as the lead writes them | once each | about 150 each |
| Ten `start` replies | once each | 10 times 85 |
| Ten notes on results | once each | 10 times 45 |
| Ten results | once each | what the prompt asked for: 10 times 200 at "the path and ten lines" |
| A question from a helper | when one asks | the question, and 60 for its note |
| An answer with `sous tell` | when the lead answers | the answer, and 15 for the reply |
| `sous status --tree` | when the lead asks | 11 lines, about 400 |
| `sous log <helper>` | when the lead asks | that helper's messages |

For ten helpers, sous adds about 1,300 tokens in replies and notes, and about 500 for the
catalog. With results of ten lines, ten helpers cost the lead about 5,300 tokens, of which it
wrote 1,500. A helper's turns, its transcript and the messages inside a helper team stay in the
helper's run. A helper that sends nothing costs nothing.

## 14. Risks

- **Codex and the shell.** A Codex member works in a sandbox, and sous accepts its requests to run
  a command (`docs/reference.md:147-148`). A `sous tell` from a Codex lead writes outside its
  workspace and can start a worker, so it depends on that request going through. The scout
  pattern has the same dependency today for `sous run`. If it proves unreliable, `tell` and
  `stop` become tools over the same functions. Stage 11's walk-through c tests it, and has not
  yet: in its five runs on 2026-12-10 the Codex lead never reached its `sous tell`. Two runs
  ended early and one waited with `wait_agent`, as "A lead that ends early" says. In the last
  two, the Codex account reached its 30-day usage limit: one lead got no reply for four minutes
  after its first call, and the other got "You've hit your usage limit. ... try again at Dec
  28th, 2026 1:16 PM.", so sous made its run wait for the reset. The risk stays open until
  walk-through c passes.
- **The model check can refuse a model that works**, such as a hidden Codex model. The way out is
  a `model` line in a file. A wrong model in a file fails the helper's first turn, and the lead
  learns it from the failure message.
- **"Ready" is not "logged in".** Stage 11 showed it on both programs (open point 8): a
  logged-out Claude Code and Codex still list their models, so `sous catalog` calls them ready,
  and a lead that picks a program from the catalog learns it is logged out only when its helper's
  first turn fails. A login check that calls no model (`claude auth status`, `codex login
  status`) would close the gap, as a new `harnesses` method, which waits for the owner's OK.
- **A lead that ends early.** A handoff to done stops every helper that still works. The count in
  each note, the skill and the member's system words are the only guard. Stage 11 met it with a
  Codex lead at low effort. In walk-through c, the lead twice handed to done right after its own
  part while its helper still worked, the second time though its prompt said "Call no handoff
  before step 4". Its last line then said "Call handoff once, when your part is done, then end
  your turn." After that line named the helpers (5.5), the lead waited instead with Codex's own
  `wait_agent`, which does not see sous helpers and held its turn, so the helper's question never
  reached it. The Codex line in 5.5 came from that run. No live run has shown yet whether a Codex
  lead follows that line. The two walk-throughs after it, c-4 and c-5, hit the Codex account's
  usage limit in the lead's first turn. The last line also allows a stop on purpose, with "or you
  mean to stop the rest", so a lead whose first good result wins may still hand to done. No live
  run has tested that clause either, and it allows what the leads in c-1 and c-2 did: hand to done
  while their helper still worked.
- **A helper that does not commit** leaves a branch with nothing to merge. Its system words tell
  it to commit, and the skill has the lead check the worktree's status first.
- **The plan before helpers is an instruction.** `start` does not check that the person said yes.
- **A question from three levels down** takes three leads' turns to reach the person.
- **Two answers.** The person can answer a helper from the page after its lead got the question.
  If the lead answers too, the helper gets both, in the order they were sent.
- **A member that unsets `SOUS_MEMBER` or `SOUS_RUN_ID`** sends as the person, with no `by`. The
  `sous:` line rests on the same variables today, and the skill tells members never to unset them
  (SKILL.md:244-245).
- **The input-name check** names a workflow input called `place` as a problem. A workflow that
  has one today stops loading until it is renamed. Such an input could never be given by flag
  anyway.

## 15. What the design leaves out

- Tools for `tell`, `stop` or the tree. Three commands do it, and a person's session can use them.
- `sous run --helper`. A run from a member's shell stays a run of its own.
- A check that a member tells or stops only runs below it (open point 2).
- A merge or take command, and any commit by sous.
- A guard on a handoff to done while helpers work, and limits on helpers, depth or cost.
- A copy of the team file, or a place for unsaved workflows. The record is the copy.
- A cut on long results.
- A refused handoff while a message waits. Every tell steers, so the helper reads it while it
  works.
- A `plan` key in the workflow file, a wildcard in `set`, and a transcript command.
- A change to the members or routes of a run that is running.

## 16. State

Update this section at the end of each stage: what is done, the pull request, and what changed
from this file.

- 2026-12-08: design written on the branch `dynamic-workflows`, from main at fd059d82, and
  fact-checked against that commit. Nothing built. Open points 1 to 8 wait for the owner, with
  the defaults above.
- 2026-12-08, ticket 1 (stages 0 and 1): `settings.ts` holds the `--set` code, and `start` takes
  `inputs`, a path and no prompt for a workflow, with the refusals of 5.2 that concern them. Teams
  DESIGN.md has the texts of open point 5 and step 3 #12, which also says a file's helper takes
  the workflow's name. That name keeps the rule of step 3 #13, so a file whose `name` key or file
  name has other characters gets "did not start", with a sentence that says to set `name` before
  the file's other problems. An input given as null counts as left out. The success replies of
  5.2 wait for stage 2, since they show each member's settings and place, so the reply names no
  run id yet. `set`, `place` and `why` pass the input check and do nothing until stages 2 and 3.
  Texts the design left open: the hints for `effort` and `harness`, which follow the one for
  `model`, the refusal of inputs that are not an object of strings, the refusal of a file's
  name, and `There are no saved workflows.` for inputs on a name when none is saved. Open point 5
  took its default: the teams promise now matches the code, and no approval was built.
- 2026-12-08, ticket 2 (stages 2 and 3): `start` takes `set`, `place` and `why`, and `sous run`
  and `sous resume` take `--set` in the grammar of 5.3, with the short form and `harness`. A
  workflow member takes `harness: codex`. `sous run` takes `--place`, and so does the page's start
  request. The replies to a start that worked are those of 5.2, with the run id. Open point 1 took
  its default: sous checks a model at the call. `startTool` and `startHelper` are async, each
  worker keeps each program's list for its life, and `sous run` and `sous resume` read the lists
  once per command. sous asks a program only what the settings need: whether it is ready, for
  every program once a `harness` is set, and its list, for the program each member whose `model`
  is set runs on. `Harness.models` takes a time limit, ten seconds unless its caller gives one,
  and stops a program that gives no list in it. A list that does not come, or comes empty, skips
  the check. `why` is kept in the helper's `parent.why`, trimmed, ahead of stage 9, which shows
  it. Changes from this file:
  - The input-name check of 5.8 names only `place`. Inputs named after the older flags keep
    loading, since `start` and the page can give them.
  - `sous check` names the `harness` problems of a file that has other problems too, since
    `parseWorkflow` now gives the team of any file whose frontmatter is a map.
  - `sous run` and `start` refuse a `harness` line on a member with an agent file, with the text
    `sous check` gives, so no run starts on a program the file does not name.
  - For `--set`, the member list of "has no member" names every member, setup and the overseer
    among them, since `--set setup.model=haiku` works. `start` reads its settings before sous adds
    those two, so its list names the helper's own members. The form with no member leaves them
    out, as 5.3 says. It also works when the one member is named `model`, `effort` or `harness`.
  Texts the design left open: "Claude Code gave no list of its models in N seconds." and its Codex
  twin for a late list, "`set` takes a list of settings, each as
  [<member>.]<key>=<value>, such as ["model=opus"]." for a `set` that is not a list of strings,
  "`why` takes one line of text." for a `why` that is not a string or holds a line break,
  "--place takes worktree or folder." for `sous run`, "The place is not worktree or folder." for
  the start request, and "A run in a worktree needs a git repository with a commit, and <folder>
  is in none. Start it in the folder." for the page's start of a worktree outside git.
- 2026-12-08, ticket 3 (stage 4, and the parts of stage 9 it shows): `sous catalog [--json]` lists
  the harnesses, workflows and agents of 5.8, and `catalog` joins the `sous:` line's words. The
  help has its line and drops the line on agent files. A helper's card shows its reason, its
  kind, each member's settings, its folder and its branch. A helper's page says who started it,
  in which run and why. A workflow outside the workflow folders reads "made for this run" with no
  link. Start has "Where it works", which shows the workflow's place, else a new worktree, and
  sends `place` only when the person picks one. In a project with no git commit it shows This
  folder and sends it, and a new worktree cannot be picked. A helper's card in a session run opens
  beside the solo card, since a session has no graph. Open point 8 took its default: "ready" is
  found, a supported version and a list of models, with no new method. `models()` now rejects
  with what the program printed when it fails, and states its limit in seconds. `--set` reads its
  settings through one function, `checkedSettings`, and `planRun` holds the one worktree check, in
  the page's words for the page. Changes from this file:
  - Section 10 counts one change to `harnesses`, the time limit and the failure text of
    `models()`.
  - The catalog's JSON also has `problems` on a workflow that does not load or cannot be read,
    and `problem` on an agent file that does not parse. The text shows them in place of the
    description, on one line, marked `problem:` or `problems:`, so each row keeps one line. A
    workflow file that cannot be read gives "<file> cannot be read: <why>.".
  - `HelperRow` has `why`, `kind`, `workflow`, `members`, `place`, `folder` and `branch`. A run's
    `workflow` has `made` when its file is outside the workflow folders.
  - Home's `projects` marks a project with no git commit `folderOnly`, from `hasCommit`, so Start
    knows a run there works in the folder.
  - 5.8 and stage 4 said the command reuses `workflowRows` and `agentRows`. Those rows cover every
    known project and pass over a file they cannot read, so the command reuses `agentsOf`,
    `agentFor`, `workflowNames` and `findWorkflow`, the functions `sous run` reads with.
  - `models()` on Codex rejects with the server's error answer while the server still runs, and
    with what it printed on stderr once it has ended.
  Texts and choices the design left open: the states `ready`, `missing`, `unsupported` and
  `failing`, where a program that lists no models is failing with "<Program> listed no models.";
  "Claude Code could not list its models: <what it printed>" and its Codex twin; the catalog
  exits 0 when a harness is not ready, shows the efforts of a ready one only, and prints "none"
  under an empty part; a workflow's name is its file's name, as `sous run` takes it; a helper is
  an agent when it has one member with an agent file; a member with no model shows "the program's
  default model" on both cards; a helper that works in its starter's worktree showed no branch,
  which slice 1's QA reversed (next entry); and the place's hint, "In a new worktree, the run
  works on a branch sous/<run> of its own. In this folder, it works on the branch the project has
  checked out.", or in a project with no commit, "The project has no git commit to branch from,
  so the run works in this folder."
- 2026-12-08, slice 1's QA of ticket 3: story 1 ran on Claude Code and Codex at f05271a0. Gates 1 to
  4 passed, and gates 5 and 6 failed (`docs/proof/dynamic-workflows/story-1-5.md` and
  `story-1-6.md`).
  - Gate 5 found that a Codex helper in a sous worktree could not commit in two of three runs. A
    linked worktree keeps its git data in the main checkout, in its git dir
    `<common>/worktrees/<id>` and in the common dir's `objects`, `refs` and `logs`. Codex's
    workspace-write sandbox lets the member write its folder only, so `git commit` could not make
    its index lock. In the first run the helper asked to run the commit with escalated permissions,
    Codex's reviewer allowed it, and the commit landed. In the other two the helper did not ask and
    gave up.
  - Three rounds let the sandbox write what a commit writes, and each review found a way for the
    member to change what git outside the sandbox does.
    - Round 1 added the git dir and the common dir's `objects`, `refs` and `logs` as writable roots.
      Its review showed that a member could rewrite the git dir's `commondir` to point git at a
      common dir it made. sous's next worktree command would run that dir's hooks outside the
      sandbox, and the person's `git status` would run its `core.fsmonitor`.
    - Round 2 ran the step under a permission profile that wrote the git dir, `objects` and the
      `sous/` refs and logs, and kept `commondir`, `gitdir`, `config.worktree`, the hooks and the
      config read-only. Its review found no way out, and warned that a member could delete another
      run's `sous/` branch and its log.
    - Round 3 opened only the ref and log of the worktree's own branch, and `packed-refs.lock`. sous
      read that branch from the git dir's `HEAD`, which the step writes, so a `HEAD` naming
      `refs/heads/sous/../../../hooks/x` or another run's branch would have given the next turn a
      hook or that branch to write. The round took the branch only when it was `sous/` and the git
      dir's own name. Its review showed that any write entry on the git dir or on a log lets the
      member replace `<gitdir>/COMMIT_EDITMSG`, `<gitdir>/logs/HEAD` or its branch's log with a
      symlink. git outside the sandbox, in the person's own commit, a Claude Code member's or a
      command Codex's reviewer lets out, opens those files in place and follows the link. Through it
      the member overwrites any file the person owns with a commit message, appends reflog lines to
      it, or creates it. git opens many such files in place, such as `MERGE_MSG`, `SQUASH_MSG`,
      `FETCH_HEAD` and the sequencer and rebase files, so a list of read entries cannot cover them,
      and a check before each git races a Claude Code member.
  - The decision: Codex's sandbox stays as it was at f05271a0, and nothing in a git dir or a common
    dir becomes writable. A Codex member in a linked worktree commits by running git with escalated
    permissions. In agent mode, the mode the cli uses, Codex's reviewer, `auto_review`, judges that
    request, as it did in gate 5's first run. The reason is that a writable git dir lets a member
    change what git outside the sandbox does, and each round turned up a new way: `commondir` and
    the hooks, a `HEAD` naming any ref, then symlinks. Section 10 counts one change to `harnesses`
    again.
  - A Codex member in a linked worktree reads one more line in its system words: "Codex's sandbox
    lets you write the worktree you work in but not its git data, which lies outside the worktree,
    so a git command that writes, such as commit, branch, tag, stash or rebase, needs escalated
    permissions. Codex's reviewer judges each such request. The worktree is on the branch <branch>."
    It gives no order to commit, so a helper that shares its starter's folder does not commit the
    starter's unfinished changes. `worktreeBranch` in place.ts reads the branch the worktree's HEAD
    names at the start of the turn, so a git dir that git named `<id>1` or a branch an earlier
    member switched to reads right. A main checkout, a folder in no repository and a detached HEAD
    get no line. In the project's own folder Codex keeps `.git` read-only too, so a commit there
    takes the same request.
  - Two guard tests keep the sandbox from widening again. On the fake codex,
    `packages/harnesses/test/codex-worktree-guard.test.ts` checks that a step in a linked worktree
    sends Codex the same flags and policies as a step in a plain folder, in each mode with and
    without a sandbox. `packages/harnesses/test/live/codex-worktree-sandbox.test.ts`, behind
    `SOUS_LIVE_SANDBOX=1` and with no model or login, starts codex-cli 0.169.0's app-server with
    sous's flags and runs a shell in a linked worktree through `command/exec`, under the turn's
    sandbox policy. The shell writes its folder, and Codex refuses `git commit` and each write to
    the git dir and its files, the refs and logs, `packed-refs.lock`, the objects, the common config
    and hooks and the `.git` file, a symlink in place of `COMMIT_EDITMSG` or `logs/HEAD`, and a
    rename over the `.git` file. Both tests fail on round 3's code.
  - The fallback, if gate 5's rerun shows `auto_review` refusing commits: sous commits a worktree's
    leftover changes at the end of a Codex member's turn.
  - Two fixes from the rounds stay. A helper that works in its starter's worktree shows the
    starter's branch on its card, as "sous/<id>, shared with <member>". `HelperRow` has
    `sharedBranch`, true when `branch` is the starter's. `sharedBranch` in store.ts takes the branch
    of the starter member's own worktree, else of the starter's run, and asks further up while each
    starter works in the same folder with no branch. So a helper of a council member in the lead's
    worktree shows the lead's branch. With no branch on the way, or a folder on the way that
    differs, the card shows none. And the description of `set` names the harness values, and 5.2's
    schema matches it: "The keys are model, effort and harness, and harness is claude or codex. sous
    catalog lists the models and efforts each harness offers."
- 2026-12-08, slice 1's QA passed (story 1, six gates; gates 5 and 6 at 8e3935d2, proofs at
  29e7c37e).
- 2026-12-08, ticket 4 (stage 5, and the parts of stage 9 it shows): a helper's question to the
  person goes to the member that started it, in the handoff order of 5.5, and the helper reads the
  reply of 5.5. `forwardQuestions` sends each question on once from the starter's loop, with `by`
  and `asked`. A helper run gets no overseer. A helper member's system words say where its
  question goes, and a helper in a worktree of its own is told to commit there. A member's
  `sous tell` records `by` from `SOUS_MEMBER` and `SOUS_RUN_ID`. The receiver reads the sentence
  of 5.7 in its note, or before the text of a steered message. A member's tell to a member that
  waits for an approval is refused and writes nothing. `needsYou` counts only approvals for a run
  with a parent, and `sous wait` and `sous run --wait` exit 3 on a question in the tree. On the
  page, a helper's card shows "Asked lead:" and the question, and the thread names the member that
  sent a tell. Open points 2, 3 and 7 took their defaults. sous checks nothing about which run a
  member tells or stops, so the `sous:` line stays the one limit. A helper keeps its starter's
  hands-off. `sous wait` exits 3 for a question in the tree, also while the run runs.
  Changes from this file:
  - 5.8 counted the run's own question whenever the run runs. It now counts only while one of the
    run's helpers has not sent its result back, as `pendingHelpers` counts it, and 5.8 says so. The
    old words conflict with tell-many.test.ts, which this ticket leaves unchanged. There a question
    is unread until the person answers it (`answer` in main.ts marks it read, and a member's later
    turn does not), so editor's "Editor asks." stays open while writer works on "Ship it.", and the
    test's last `sous wait` must give 0 once editor hands to done. 5.8's reason is the helper case:
    today `sous wait` waits while a helper is pending, so the person's agent never sees the lead's
    question. The rule keeps that reason. wait-own-question.test.ts holds the case it decides.
  - 5.5 said a worker killed between the append and the save of `asked` sends the question once.
    It sends it again when it comes back, as `deliverHelpers` does with an ending, and 5.5 now
    says so. Saving `asked` first would lose the question instead.
  - `receiverOf` moved from main.ts to show.ts, so main.ts stays under its line cap.
  - The helper sentence in the system words names `sous status --tree <id>` with the run's own
    id, though `--tree` comes in stage 8.
  Texts and choices the design left open:
  - When the question is in a helper, `sous wait` prints the question on stdout and "It is in run
    <helper>, a helper of run <run>, which still runs." on stderr, and its JSON holds `helper`.
  - In the tree, only a helper's approvals count, since its other questions go to its starter.
  - A hands-off starter's `nobody` line for a helper's question names the member that started the
    helper, in `starter`. `sous status` and `sous log` print "migrator -> person, lead answers in
    the person's place", and the page reads "migrator asked you, and lead answers in your place,
    since this run is hands-off."
  - A helper's card shows "Asked lead:" only while the helper runs or waits. A stopped, failed or
    done helper keeps its ending's text.
  - `sous run --wait` follows the tree as `sous wait` does. `sous log -f` does not.
  - `needsYou` treats a run as a helper only while its starter's record exists.
  - The worktree line reads the helper's own `branch`, so a helper in its starter's worktree gets
    no line.
  - A member's tell keeps the person's bubble on the right of the thread, headed "lead to", or
    "lead of run <id> to" when lead did not start this run.
  - A forwarded question's `by` reaches the page's `MessageEntry` too, and no view code reads it
    there yet.
- 2026-12-09, ticket 5 (stages 6, 7 and 8): when a helper's message reaches its starter, the turn's
  note says what happened, with the sentences of 5.4 and the count line. `helperNotes` in
  helpers.ts derives each note when the turn starts, from the waiting messages and the helpers'
  records, and `turnPrompt` puts it before "The message below is from <name>.". Nothing new is
  stored. `sous stop <helper>` tells the member that started it: after `stopTree`, `tellStopped`
  writes the message and `delivered` under the starter's lock. The page's Stop runs the same
  command, and `helper-stop-alone.test.ts` proves it. `resumedHelpers` gives the helpers that a
  resume of the tree brings back. `sous status --tree <run> [--json]` prints the tree, from the new
  file tree.ts. Open points 4 and 6 took their defaults. `--tree` is a flag, so
  `sous status <run>` keeps its layout, and only the texts listed below change in it. A stop of
  one helper tells its starter, and the helper stops counting as pending. The help's status line
  shows `[--tree]`, and `commands.test.ts` passes as it was. Teams DESIGN.md step 3 #16, #17, #21
  and #22 have the texts of section 10.
  Changes from this file:
  - 5.8's example of `--tree` began with `session: agent waits for 2 of 3 helpers`. The top line is
    a list line like the others, `(claude, worktree): Build the cache.`, and 5.8 now shows it.
  - 5.6 now says that a helper whose run is gone counts for none, as `pendingHelpers` reads only
    the helpers whose record exists.
  - `resumeOne` moved from main.ts to runs.ts, and `listTrees` to tree.ts, so main.ts stays under
    its line cap. `helperMembers` moved from api.ts to show.ts, since the tree prints each run's
    members too.
  - `sous status` and `sous log` name the member that sent a tell, as the page does: "agent ->
    migrator", or "agent of run <id> -> migrator" when agent did not start the run. A helper's
    question that went to its starter reads "migrator asked agent: <question>" in place of "waits
    for you", in any status, so a stopped helper no longer says it waits for the person.
  - The head of a helper's page says "Waits for <member>" in place of "Needs you" while its
    question waits for its starter.
  - A stop of a helper whose question waits for its starter writes the reason "Stopped while it
    waited for agent's answer.", with its starter's member. A run whose question waits for the
    person still gets "Stopped while it waited for the person.".
  - Section 7's table gave the count line to any of the three notes. It comes only with a helper's
    message, as walk-through c says, and the table now says so.
  - `starterRun` in show.ts gives a run's starter while its record is there. `personQuestions`,
    `needsYou`, `topRuns` and `tellStopped` all ask it. `helpersOf` gives each helper's record
    with its run, so `pendingHelpers` and `helperNotes` read it once, and a helper discarded
    between two reads cannot stop its starter's loop.
  Texts and choices the design left open:
  - An interrupted helper's note reads as a stopped one's: "The helper <name>, run <id>, is
    interrupted. sous resume <id> lets it go on."
  - The unread message is the last message with `by` from this member to the helper that the
    helper never read, quoted for a helper that is done, failed or stopped. Its first 200
    characters come with no ellipsis.
  - The branch sentence comes only for a done helper in a worktree of its own.
  - The count line comes only in a turn that has a helper's message, and leaves out a helper whose
    run is gone.
  - In the tree, the name, the settings and the question's member come first, and only what the
    run says is cut to 70 characters. `--tree --json` is printed with an indent, as `--json` is.
  - The tree shows a helper's question to its starter in any status, as `asks` on the page's
    helper row does. The card shows it only while the helper works.
  - `sous status --tree` with no run, or with two, exits 2 with "sous status --tree takes one run
    id."
  - `sous wait <helper>` exits 3 while the helper waits for its starter's answer, since the
    helper's run waits.
  Fixes after slice 2's QA:
  - The lead's run waited for the person while `sous resume <helper>` ran, so the lead got the
    helper's ending only after the person answered. `startWaitingStarter` in helpers.ts now starts
    the starter's worker under the starter's lock when its run waits for the person, as `send` in
    main.ts does for a tell, and `sous resume <helper>` calls it after the resume. The helper is
    pending again, so that worker keeps going until the helper's ending, its question or a stop of
    it reaches the starter. A starter's run that is stopped, interrupted, done or failed stays as it
    is. A resume of the tree sends no stop message, and its starter already runs. 5.8's bullet on
    `sous resume <helper>` says that the resume starts the worker of a starter that waits for the
    person.
  - The solo card and the member card's Agent row name the program of a session member with no
    agent file: "a plain Codex session" for a member on Codex.
  - On a helper's page the thread heads the brief with the member that started the helper, "lead
    to", as it heads that member's tell. The API gives a helper's brief entry its run's `parent`
    run and member as `by`. The stored brief keeps no `by`, so the helper's first turn and the
    notes of 5.4, 5.7 and section 7 stay as they were. `sous log` and `sous status` read the stored
    message, and still show the brief as from the person.
- 2026-12-10, slice 2's QA passed (story 2, five gates; the first run at d84faf4d failed gate 5
  and found the resume of gate 4, fixed at eef109f3; gates 4 and 5 passed again, proofs at
  3bbff405).
- 2026-12-10, ticket 6 (stage 10): the skill has section 8's two rows, its two lines in "Steer,
  stop and look", the section "Lead with helpers" and the member's sentence, and its description
  names a lead that starts its own helpers. The help's Members line is 5.9's, and `build-lead.md`
  has its line. A member that may start helpers reads how to wait for them: it ends its turn, its
  next turn starts when a helper's message comes, and a handoff to `person` asks a question. One
  with a route to `done` also reads that a handoff to `done` stops every helper that still works.
  The description of `start` says both. `words-helpers.test.ts` and `walkthroughs.test.ts` hold
  stage 10's proof on the fakes. A rule of the fake claude takes a `model`, so the three builders
  of walk-through b, one agent with one prompt, answer apart. Changes from this file:
  - Slice 1's QA saw a council lead hand to `person` while it waited for its helpers, so the
    words, the skill's "While they work" and `build-lead.md` say how a lead waits. 5.2's
    description, 5.5's helper sentence and section 8's text now hold those sentences. The last
    bullet of "While they work" became a paragraph after the list, on when to hand to `done`.
  - Section 8's second row reads "any of these, in the user's checkout and not a new worktree",
    and it comes after "a task whose shape isn't known yet". "the same" pointed at the row above
    it, which is not the row the design meant.
  - Slice 1's QA, gate 5: the Codex git line reaches any Codex member whose folder is in a git
    repository: a linked worktree, the project's own folder, a branch or a detached HEAD. It
    reads "Codex's sandbox lets you write the folder you work in but not its git data, which lies
    outside the worktree." or "..., which Codex keeps read-only.", then "Ask for escalated
    permissions on the first try of each git command that writes, such as git add, commit,
    branch, tag, stash or rebase. Codex's reviewer judges each such request.", then "The folder
    you work in is on the branch <branch>." or "The folder you work in has a detached HEAD, on no
    branch.". `gitPlace` in place.ts replaces `worktreeBranch` and gives whether the folder is in
    a linked worktree, and its branch.
  - Walk-through a's catalog prints "none" under an empty part, as ticket 3 built it, and its step
    5 quotes the lead's system words. Section 12's line numbers are those of this ticket.
  - Section 13 counts the longer helper sentence, the longer description of `start` and the
    skill's section as written.
  - Ticket 5's texts that were not true: the quote of an unread message is cut by code points, and
    ends with "..." when cut. A helper's question that got its answer before the starter's turn,
    such as from the person in the helper's thread, gets "The helper <name>, run <id>, asked the
    question below and got its answer before this turn, so it needs none from you.", and the
    helper is not counted as waiting. The tree says "asked <member>" for a helper that stopped,
    failed or was interrupted with its question open, and "asks <member>" while it works.
    `sous wait <helper>` on a question that went to its starter prints "It is a question to
    <member> of run <id>, which started this run." on stderr, and its JSON holds `to`, the run and
    member.
  - `sous status` and `sous status --json` read each record once, so a run that `sous discard`
    deletes meanwhile is left out and fails nothing. `sous status <run>`, `sous status --tree` and
    `sous stop` read a record more than once. The head line of `sous status <run>` shows the run as
    it was when it read the record. `sous stop` on a run that `sous discard` deleted prints "Run
    <id> is gone.". `sous stop` skips a write into a run that `sous discard` deleted, such as the
    stop of a helper that waits, or the message that tells its starter.
    `unlessDiscarded` in store.ts gives a fallback value when a change throws and the run's record
    is gone. `topRuns` gives each run with its record, and the show.ts functions that read a record
    take it as an optional argument. `questionsOf` gives a run's open questions to the person and to
    its starter, and `helperNotes` takes the run's hands-off. `memberSettings` in show.ts gives one
    member's settings, for the page and the tree. `unreadable` in errors.ts words "<file> cannot be
    read: <why>." for the catalog and the schedules.
  - In the tests, world.ts's `turnOn` became `turnWith`, since `turnOn` in schedules.ts turns a
    schedule on, and `taskRead` waits until a helper read its task.
- 2026-12-10, ticket 7 (stage 11): `packages/cli/test/live/walkthroughs.test.ts` plays
  walk-throughs a, b and c on the real `claude` and `codex` behind `SOUS_LIVE=1`, every member on
  Haiku at low effort or gpt-6-luna at low effort, and `assertModels` checks each session and
  rollout. Each run is a prompt alone. The test checks that the project has no workflow file, that
  the run has the prompt's one member, and that the lead started each helper with `start`. It
  checks code words, the records, the notes and each question's route, and prints what the
  sessions cost. Live results:
  - b passed on its third run, for $0.0222 over four sessions, all on Haiku. Its first two runs
    ($0.0230 and $0.0233) failed on the test's own checks: an agent's helper keeps the agent's
    name, and the lead named a branch through a shell variable.
  - c failed five times, and its lead never reached the `sous tell` it exists to prove. Two
    runs ended early, one waited with `wait_agent`, and the last two met Codex's usage limit
    (section 14). Each cost under $0.01 on Claude Code. On Codex the first four read 156,042,
    136,607, 97,133 and 18,688 input tokens, most of them cached, and the last read none.
  - a has not run, since its one Codex helper needs the account that reached its limit. a and c
    wait for the limit's reset on 2026-12-28, or for another Codex login.
  Point 8's record is in section 3 and section 14: "ready" means less than "logged in" on both
  programs, and no harness method was added. Section 11 names the one pull request and its
  seven tickets. Changes from this file:
  - 5.5, from slice 2's QA: a helper member's line on `done` adds "Send your result that way and
    not to person, since after a handoff to person you wait for an answer."
  - 5.5, from walk-through c: a member with a route to `done` that may start helpers ends on
    "Call handoff once, when your part is done and no helper of yours still works or you mean to
    stop the rest, then end your turn.", and a member on Codex that may start helpers reads the
    line on `wait_agent`. Section 14's "A lead that ends early" has the runs behind both. The
    clause "or you mean to stop the rest" came from ticket 7's review. Without it, the last line
    forbade the early stop that the helper sentence allows.
  - 5.8: a resume of a tree leaves out each helper below a helper that is done or failed.
    `sous resume <helper>` prints "Its starter, <member> of run <id>, goes on." when it sets the
    starter's run going, and `startWaitingStarter` gives that member.
  - `sous status` and `sous log` show a helper's brief as from its starter, as the page does.
    Ticket 5's line said they still showed it as from the person.
  - `sous status --tree <run>` and `sous wait <run>` read the run's record once, through
    `oneRecord`, and pass it down. `treeLines` and `treeJson` take it, and `follow` takes it and
    gives the record it read last. When a later read finds no record, `sous wait` ends with "Run
    <id> is gone." `sous wait` on a waiting run whose question and record are gone by the time
    `ending` reads them ends the same way. `readRecord`, the thread's lines and `readMembers` read
    a file that `sous discard` deleted after the check as not there, and a path below a file, such
    as a run id that names the `.DS_Store` in the runs folder, as not there too (`textIfThere` in
    store.ts). The lock code keeps its own read, `lockText`. Only a missing lock (ENOENT) counts
    as let go, and a link to nothing reads as missing too. Any other read error throws, such as
    ENOTDIR for a link to a path below a file, since a wait for that lock would never end.
  - `questionsOf` also gives the open questions in the thread's order, which `sous status <run>`
    prints. `gitPlace` reads the branch with `git branch --show-current`. `plainSession` in the
    page's format.ts words "a plain <program> session" for both cards.
  - In the tests, `plain-run.ts`, `discard.ts` and the page's `thread.ts` in `test/helpers/` hold
    what two test files each copied, and world.ts's `firstTurn` waits for a member's first turn.
    `keepRuns` in `discard.ts` puts a run's folder back through a copy and one rename, so a worker
    that reads the run meanwhile never finds a record half written. The test world records each
    worker's pid it finds in a run's record, after every sous command and at each look of
    `until`, and kills them all when it closes, so a worker whose run's folder a test deleted ends
    with its fakes. The live world gains
    `ownTmp`, `assertModels`, `reportCost`, more of each Codex rollout and each Claude Code
    session's cost. The merge walk-through counts a look at the branches only in a command before
    the one that merges.
  api.ts still reads a record with `!` in four places, so a page request that races `sous
  discard` answers 500. This ticket left that as it was.
- 2026-12-10, slice 3's QA: not yet run.
