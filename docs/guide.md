# The sous guide

`sous` runs saved workflows on this machine, in the background. A run keeps going when the terminal
closes. When an agent needs you, `sous join` opens its session in your terminal. A run pauses on a
failed step and waits out the subscription limit. A service starts scheduled runs and resumes paused
ones.

Install it with `npm install --global @sous-run/cli`. The README has the details. `sous --version`
prints the version, and `sous update` installs the latest one with the package manager that
installed sous. `sous update --check` only says whether a newer one is out, and `--json` gives
`version`, `latest`, `install` (`npm`, `pnpm`, `bun`, `yarn` or `source`), `command` and `updated`.
A build from source gets no update command: pull the repository and build it again.

To build it from the repo root:

```sh
pnpm install
pnpm build
node packages/cli/dist/cli.js help
```

## Folders

The home folder is `~/.sous`, or `$SOUS_HOME`. A project's `.sous/workflows/`
holds its own workflows, which win over the home folder's on a name clash. The project is the
nearest folder up from where you run `sous` that has `.sous/` or `.git`, or the folder
`--project <dir>` names.

| Path | What it holds |
| --- | --- |
| `workflows/<name>.js` | saved workflows. `<name>.workflow.js` works too, and wins over `<name>.js` in one folder. |
| `secrets.env` | `KEY=value` lines. Code steps get them in their environment, and an MCP server's settings can use them as `${KEY}`. Agents don't get them. The shell environment works too. |
| `config.json` | `maxAgents` (4), `defaultPlace` ("worktree"), `defaultModel`, `defaultHarness`, `rulesyncGlobal`, `notify` (true), `keepDays` (all kept), `retries` (2), `budgetTokens` (none) |
| `runs/`, `records/`, `inbox/`, `logs/` | run state, one record per run, open questions, one log per run |
| `approvals.json`, `approved/`, `seeded.json` | the person's yes to each workflow's exact text. See [Approving workflows](#approving-workflows) |
| `events.jsonl` | one line per write: who did it (`by`: person, agent or sous), through what (`through`: the person's terminal, Claude Code, Codex, a step of a run, a schedule, or the service), and the run, question, schedule or value. Free text is redacted and cut to 1,000 bytes |
| `calls.jsonl` | with `SOUS_TRACE_CALLS=1`, one line per call: its words, exit code, error code and where it came from |
| `worktrees/`, `scratch/` | the places runs work in |
| `requests/` | the sous commands a step hands to its run's worker, and their answers. Each request carries a hash of the step's session token and a signature by it, never the token. `sous forget` and prune remove a run's. |
| `sources/` | sources of your own, for every project. A project's `.sous/sources/` comes first. See [Triggers](#triggers) |
| `items/`, `triggers/` | one claim per outside item, forever, and the triggers that are on with their cursors and log |

Agents and MCP servers come from [rulesync](https://github.com/dyoshikawa/rulesync)'s folders and
from the harnesses' own folders. sous reads them and never writes into them. See
[Agents](#agents).

## A workflow

A workflow is a JavaScript file. Its `meta` says what it takes and gives, and needs a `name` and
a `description`:

```js
export const meta = {
  name: "ticket",
  description: "Implement a ticket, review it, verify it",
  inputs: {
    ticket: { type: "string", description: "What to build", required: true },
    rounds: { type: "number", default: 3 },
  },
  outputs: { summary: "What was built" },
  place: "worktree",      // or "folder", "none"
  concurrency: 2,         // steps at once in this run
  startedBy: "people",    // agents may not start it; the default is "anyone"
  timeout: "2h",          // then the running steps stop and the run pauses
}

const impl = session({ label: "implementer", agentType: "implementer" })
const built = await impl.send(`Implement this ticket:\n${args.ticket}`)
const review = await agent(`Review the change for: ${args.ticket}`, {
  agentType: "reviewer",
  label: "reviewer",
})
await impl.send(`Address this review:\n${review}`, { label: "fix" })
return { summary: built }
```

A `schedule` in the meta starts the workflow on a timer, as in
[Schedules](#schedules-and-the-service).

An input of type `json` may take a `schema`, a JSON schema object. sous checks the value against
it with the other inputs, before the first step, and a value that does not fit fails the run or
the `workflow()` call with the field and the reason. `schema` in the meta is the shape of the
workflow's result. A result that does not fit fails the `workflow()` call, or the run at the top
level. `outputs` stays a description only. `sous check` refuses a schema that is not an object.

`sous run ticket --ticket "Add a --json flag"` turns flags into `args`. A path to a script file,
such as `./ticket.js`, runs that file instead of a saved workflow. `sous workflows` lists the saved
workflows and their inputs.

`sous check ticket --ticket x` checks a workflow without running it: the script parses, the inputs
fit, each workflow, agent and MCP server it names exists, and each agent can run on the harness its
step picks. An agent that an input names, as `agentType: args.planner`, is checked with the
value given, else the input's default. A script file that `run()` names and that is missing is
only a note, since it must exist where the run works. With no inputs given, the check skips the
required ones.

`sous check ticket --ticket x --dry-run` then runs the workflow once with stand-in agents, to catch
mistakes in its steps and in how they connect. Each agent step's stand-in answers at once through
`report`, as an agent does: `done` with a value that fits its schema, where booleans are true so
loops end, or else with a line of text. Code steps
run for real, in the workflow's own place, except that a worktree stands in for the project
folder, or a scratch folder outside git. `SOUS_PROJECT` still names the real project folder, so a
code step that writes there changes the project. Each question gets a stand-in answer, and a
breakpoint is approved. Nested workflows run
too. At the end the run, its worktrees and its scratch folders are deleted. The command exits 0
when the run completes, and 1 when a step fails or the script throws, with the reason.

A made-up value rarely matches real data, such as an id the next step looks up. `--answers
answers.json` gives the stand-ins' answers by step label, or by a pattern with `*`. A list is a
series of answers given in turn, the last one repeating:

```json
{
  "reviewer *": [
    { "approved": false, "review": "Add a test" },
    { "approved": true, "review": "Good" }
  ],
  "implementer*": "Done. The tests pass."
}
```

A step that runs until done takes its turns from the answers. A status name plays one turn, so
`["working", "working", "done"]` is three turns. So does an object with `status` and no other key
than `status`, `result` and `message`. Any other answer is "done", with that answer as the result.
With no answer, the stand-in says "done" at once. A status other than "done" plays once, so when the
answers run out on "working" or "question", the step says "done". A check command runs once: the dry
run prints its exit code, and `--json` lists it under `checks`. Then the step goes on as if the
check passed. An agent's question gets a stand-in answer, as a question from `ask()` does. In a
room's talk, each member's stand-in says once to all and then reports. A member's answers are
statuses, as for a step that runs until done, and with none it reports "done". A member other than
the decider reports no result, and the decider's stand-in reports a decision made from the room's
`schema`.

A dry run of the example ticket workflow found a bug: when the implementer changed nothing, the
commit step failed with "nothing to commit". The workflow now commits only when a file changed.

### Steps

A script has these steps (see also
[the engine README](../packages/engine/README.md#the-script-dsl)):

- `session(options)` makes a handle for one agent session that several steps share. It starts
  nothing. `<handle>.send(prompt, options)` runs one step on it. The first send starts the
  session, and each later send goes on in it, so the agent keeps what it saw:

  ```js
  const impl = session({ label: "implementer", agentType: "implementer" })
  await impl.send(`Implement this ticket:\n${args.ticket}`)
  const review = await agent("Review the change", { agentType: "reviewer", label: "reviewer" })
  await impl.send(`Address this review:\n${review}`, { label: "fix" })
  ```

  A handle's options hold for every step on it:

  - `label`, required. No other handle and no `agent()` step of the workflow may use it, since
    `sous join` finds a session by it.
  - `agentType`, `model`, `effort`, `mode`, `skills` and `mcp` (server names, see
    [Agents](#agents)).
  - `mcpServers`, servers given in full, and `cwd`, the folder the session works in.

  A send's options belong to that one step:

  - `label`, the step's name in `sous log`, `sous tell` and `--answers`. It defaults to the
    handle's label.
  - `schema`, `timeout` ("10m"), `retries`, `images` and `phase`.
  - `model`, which must name a model on the handle's program.
  - `until`, `"done"` by default or `"turn"`. A step runs turns in its session until the agent
    reports `done`. Each turn reports a status: `done` with its result, `working` when there is more
    to do (sous sends `Continue the task.`), or `question` when the agent needs the person. A turn
    that calls its program's own question tool, such as Claude Code's `AskUserQuestion`, ends as a
    question too. The step then waits for the person, who steps into its session with `sous join`
    and answers there, as in [Stepping into a session](#stepping-into-a-session). `sous answer` and
    the page refuse such a question. With `until: "turn"` the step ends with its one turn and
    returns its text, or with a schema the result of its report. A `working` report ends such a
    step too, so with a schema its result must fit. After a question, the step goes on in its
    session with `Continue the task.` and ends with that turn's report. On a step with no schema, a
    `done` report with no result gives the turn's last text, or `""` when the turn wrote none.
  - `ask`, `true` by default. `ask: false` takes `question` out of the status and the question
    tool out of the program, so the step never waits for the person.
  - `check`, run when the agent reports `done`: a command, a function, or a list of them, in
    order. A command runs as a code step labelled `<label>: check`, in the step's folder, and
    passes when it exits 0. A function gets the result and the round, and returns `true`,
    `false` or `{ ok, feedback }`. A failed check sends its output or its feedback as the next
    turn, in the same session. The step returns the result once every check passes.
  - `maxTurns` and `maxRepairs`, off unless set. `maxTurns` counts every turn sous sends in the
    step, status question turns too. A turn that a done report from a `sous join` session ends
    sends nothing, so it does not count. `maxRepairs` counts the stops sous refused for want of a
    report, and the status question. It may be 0. Reaching `maxTurns` fails the step with the code
    `STEP_LIMIT`. A step whose refused stops and status questions go past `maxRepairs` fails with
    the code `NO_REPORT`, and the message names `maxRepairs`. The script can catch either.
    Uncaught, it fails the run.

  A step's turn ends on its last report to sous, a call of `mcp__sous__report`. The programs get
  no output schema of their own. A step's `schema` goes in the turn's note, on the line `The
  result of mcp__sous__report must fit this JSON schema:`, and a report whose result does not fit
  comes back as the tool's error, so the agent can call it again. A turn that ends
  with no report is never read as done. sous refuses its first stop, and the agent goes on in the
  same turn. A turn that still ends with no report gets the status question, `Call
  mcp__sous__report with your status: "done" with your result, "working", or "question".`, once,
  as a turn of its own. A step that stays silent after it fails with the code `NO_REPORT`, which
  the script can catch. With `maxRepairs: 0`, sous refuses no stop and asks no question, and a
  turn with no report fails the step with `NO_REPORT` at once. A step with `until: "turn"` and no
  schema needs no report. The journal row of each turn keeps its sous calls, and counts the
  refused stops, status questions and refused calls. Each turn is one call of the step. A call
  whose turn ended with no report has the status `silent`, never `done`. The call after which the
  step fails, with `NO_REPORT` or with `STEP_LIMIT` right after a silent turn, has the status
  `error` and that code. A call whose program fails writes no journal row, and its step in the run
  state keeps the sous calls and counts of its turn instead.

  A prompt goes to the agent as written, the same text you would type in the session. A prompt that
  starts with a slash command, such as `/goal every test passes` or `/code-review`, runs that
  command, and the step ends on the agent's report, as any step does. A `--note` goes before the
  prompt as a text of its own, so a slash command still starts its own text. `sous check` notes a
  prompt that starts with a value made at run time, since a value that starts with `/` would run a
  command.

  Codex reads no slash command from text, so on Codex sous sends each one to what the Codex app
  server has:

  - `/goal <objective>` sets the session's goal. Codex runs its own turns until the goal is met
    or blocked, and a stop pauses the goal. A goal turn whose report says done also pauses the
    goal, and the step goes on to its checks. A note goes after the objective.
  - `/goal` alone answers with the goal and its status, and `/goal clear` clears it. Neither
    command calls the model.
  - `/review` reviews the changes not committed, and `/review <instructions>` follows its own
    instructions, with a note after them. The answer is the review.
  - `/compact` compacts the session. The answer is `Context compacted`. `/review` alone and
    `/compact` take no note, and the step's notes say so.
  - `/prompts:<name> <arguments>` sends the file `<name>.md` from the `prompts` folder of Codex's
    home, with `$1` to `$9`, `$ARGUMENTS` and `KEY=value` arguments filled in.
  - `/<name>` runs the skill of that name, from the skills Codex finds for the step's folder.
  - Any other command fails the step, and the message names it. A path such as `/tmp/notes.txt`
    at the start of a prompt goes as text.

  `/goal` alone, `/goal clear`, `/compact` and any `/review` run no turn of the session's own
  agent, so none of them reports. A review runs in a thread that Codex starts for it. A step that
  needs no report ends with the command's answer. A step with a schema or `until: "done"` gets the
  status question after it, in the same session, and never the command again.

  A handle runs one step at a time, and a second send while one runs fails the script. The
  handle's `label` and `cwd` are plain strings, for code steps: `sh("npm test", { cwd: impl.cwd })`.
  `--set <label>.model=` may change a handle's model, to another on the same program. Any other
  `--set` on a handle fails the script. A session option on `send()`, or a send option on
  `session()`, fails the script and names where it goes. With `place: "worktree"` the handle gets
  a worktree of its own when `session()` is called, and its `branch` names the branch. See
  [Places](#places).

  A step's turns run in one open program. The program closes when the step ends, before a
  question waits, when the run pauses or stops, and after a failed turn, whose retry resumes the
  session in a new program. On Claude Code it also closes when a turn ends with a background task
  still running, such as a shell command the agent left running. The next turn then starts in a
  new program, and that task is gone. The next send starts the program again and resumes the
  session, so an idle session holds no process.

  `<handle>.fork(options)` makes a new handle whose session starts as a copy of this one, as its
  last finished turn left it. It takes a handle's options and keeps its parent's for those it
  does not set. It needs a new `label`, and a `model` on its parent's program. The fork's turns
  never reach its parent's session, and the parent's later turns never reach the fork's. fork()
  fails the script before the handle's first send finishes and while a send runs. A fork without
  `place` works in its parent's folder, on the same branch. With `place: "worktree"` it gets a
  worktree of its own, made from the last commit of its parent's folder, so the parent's
  uncommitted work is not in it. A fork's cost counts its own turns only.

  ```js
  const plan = session({ label: "planner" })
  await plan.send("Read the code and plan the change.")
  const a = plan.fork({ label: "plan a", place: "worktree" })
  const b = plan.fork({ label: "plan b", place: "worktree" })
  await parallel([
    () => a.send("Build it with a new table."),
    () => b.send("Build it with a new column."),
  ])
  ```

  `can` is a session's grant: what its agent may do with the sous tools. It takes `start` (`true`,
  or limits `{ max, model, children }`), `say` and `stop` (lists of handles, never labels), and
  `run` (`false`, or the names of the saved workflows it may start, any when left out). Without
  `can`, a session lists `mcp__sous__report` alone, and outside a room it reaches no other session.
  `say` lets it message those sessions, one way: they cannot answer unless their own `can` names it.
  Each recipient reads the message at the start of its next turn, and that turn's journal row lists
  it as delivered. A `say` from one of the agent's own subagents counts as the session's. `start`
  lists `mcp__sous__start`, with which the agent starts helpers, as in [Helpers](#helpers). A fork
  without its own `can` has none of its parent's. A `say` to a session outside the grant, or any
  call to a tool the session does not list, is refused with `outside_grant`. A refused call's reply
  names the sessions the agent can reach, and the turn goes on. `can` stays out of a step's hash, so
  a resume with another `can` replays the turns it has. `--set` never changes it, and `sous check`
  refuses a key it does not know.

  ```js
  const lead = session({ label: "lead", can: { start: { max: 2 } } })
  const reviewer = session({ label: "reviewer", can: { say: [lead] } })
  ```
- `agent(prompt, options)` is one send on a fresh session that no later step uses. It takes a
  handle's options and a send's options, and `place: "worktree"` (see [Places](#places)). Its
  `label` may repeat.
- `room(options)` makes a room for the sessions of several handles and starts nothing, as
  `session()` does. `<room>.talk(options)` lets them talk in rounds until they agree or one of
  them decides. Each turn of a member is one send on its handle, in its own session, so the
  journal, a resume, retries, `sous tell` and `sous join` work for it as for any send. Only the
  members hear what the room says. A session of the run outside the room hears none of it.

  - `members`: two handles or more, or `{ session, role }` to give a member a role. Each member is
    another session, and no member's label is `all`.
  - `goal`: the text of what the room must reach. `name` names the room in the log and on the page.
  - `turns`: `"together"`, the default, lets every member with something new speak at once in each
    round. `"in order"` lets them speak one at a time, in the order of `members`. `"moderated"`
    lets the decider speak first and after each other turn, and name who speaks next.
  - `hears`: `"all"`, the default, gives every member every message. `"addressed"` gives a member
    only the messages to it or to all.
  - `decider`: the handle of the member who decides. `schema`, a JSON schema object, is the
    decision's shape, and needs a decider.
  - `maxRounds`: the room ends after this many rounds. A room has no limit unless it sets one.
  - `opening`: messages said before round 1, as `{ from, to, text }`.

  `talk(options)` takes `rounds`, which stops this talk after that many rounds with
  `ended: "paused"`, and `goal`, a new goal from this talk on. In the room's first talk every
  member speaks in round 1, and again once another member sent a message to it or to all. A later
  talk goes on from the transcript: each member with a message it has not read speaks, and with
  none the talk ends `"quiet"` at once. A new goal makes every member speak. `maxRounds` counts
  the rounds of all the room's talks. A second `talk()` while one runs fails the script, and so
  does a `talk()` while a `send(prompt, { in: room })` of the room runs.

  sous gives each turn its own note, apart from the prompt: the room's rules in a member's first
  turn, the goal when it changed, and the messages the member has not read. The prompt is `The room
  opens.` in a member's first turn of the room's first round, and `You have new messages.` in every
  later turn. A member speaks with `mcp__sous__say`, to members by their labels or to `all`, and
  ends its turn with `mcp__sous__report`: `"done"` when it has nothing more to add, or `"working"`
  when it wants to speak again. In a room turn `all` means the room's members. A say to the members
  goes into the room's transcript, never into the run's message store. A say to a session outside
  the room is refused with `outside_grant`, unless the member's `can.say` names that session, and
  the turn goes on. A room turn cannot start helpers: a `start` in it is refused with
  `outside_grant` whether or not the member's `can` has `start`, the reply says why, and the turn
  goes on. A member's `send` with `in` is not a turn of the room's talk, so a member whose `can` has
  `start` may start helpers there. Only the decider's report carries a result, `{ decision, next }`.
  `decision` fits the room's `schema`, or is text without one, and is null while the decider has not
  decided. `next` names the member who speaks next in a `"moderated"` room, and is null in any
  other. A decider's report with no result decides nothing. A result from any other member, or from
  any member of a room with no decider, is refused with `bad_result`. A turn that ends with no done
  or working report, even after sous asks for its status, counts as a member that said nothing and
  is done. So does a turn whose step fails its last try with an error sous handles itself, such as a
  usage limit, since that step gives back null. Any other failure of a turn pauses the run, as a
  failed step does outside a room.

  A talk ends `"decided"` when the decider decides, `"agreed"` when every member is done in a room
  with no decider, `"quiet"` when no member has anything new, `"limit"` at `maxRounds`, and
  `"paused"` after its `rounds`. When more than one of these happens in the same round, the talk
  ends with the first in that order: `"decided"`, `"agreed"`, `"quiet"`, `"limit"`, `"paused"`.
  So a talk whose last round is also the room's `maxRounds` ends `"limit"`. A decider that has not
  decided gets one more turn to decide when the talk ends `"quiet"` or `"limit"` after at least
  one of its rounds ran. A talk that ends `"paused"`, or ends at once with no round run, gives it
  none. When a member's agent asked, or a person stepped into its session, the other members go
  on, and its answer joins the room at the next round. A `"moderated"` room waits for it.
  `talk()` returns `{ ended, decision, rounds, transcript, members }`. `rounds`, `transcript` and
  `members` cover the whole room so far, and `decision` is this talk's: null unless the decider
  decided in it. `transcript` lists each message as `{ round, from, to, text }`.

  `<member>.send(prompt, { in: room })` gives a member text of its own, as typed. It is an
  ordinary step on the member's handle, and its turn gets the room's note. Its say calls join the
  transcript under the last round run, 0 before the first talk, and the members they name speak in
  the next talk, also those that were done. Its report is an ordinary step's, so it may take a
  `schema` that its result must fit. It takes no `until`, and it is refused while the room talks
  or for a handle that is not a member. A send without `in` to a member is refused while its room
  talks. `agent()` takes no `in`.

  A room's note, its rules and its prompts are sous's words, so they stay out of a turn's call
  hash. A resume rebuilds the transcript from the say calls each replayed turn's journal row
  records, and starts no agent for them. What the script wrote for the room counts in the hash of
  each of its turns: the room's goal, a talk's goal, each member's role and the opening text. A
  resume after you change one of them runs the room's turns again. The room's name, `turns`,
  `maxRounds` and `hears` stay out of the hash, so a resume after you change only those reuses
  the turns the run has.

  The run page shows each talk as one box with a lane per member, with how that talk ended and the
  goal it ran with. Its panel shows the messages by round and the talk's decision. A talk that has
  not run shows the goal the text gives it: the last `goal` of a talk above it in the text, else
  the room's. The graph reads the text in order, so the goal of a talk in a branch shows on the
  talks after it, whether or not the branch runs.

  ```js
  const claude = session({ label: "claude", model: "claude/opus" })
  const gpt = session({ label: "gpt", model: "codex" })
  const lead = session({ label: "lead" })
  const parser = room({
    goal: "Agree on one plan for the parser.",
    members: [claude, gpt, lead],
    decider: lead,
  })
  await claude.send("Read the parser first.", { in: parser })
  const first = await parser.talk({ rounds: 2 })
  const second = await parser.talk({ goal: "Agree on the tests too." })
  second.decision
  ```
- Code steps: `sh(command)`, `js(source, input)`, `py(source, input)`, `run(file)` and
  `waitUntil(command, { every })`. They run on this machine, count no tokens and take no agent
  slot. Each returns `{ code, stdout, stderr, result }`. A non-zero exit fails the step unless
  `allowFail: true`. They run in the run's place, and `SOUS_PROJECT` holds the project folder. A
  code step is tried once unless it sets `retries`.

  Code steps take structured input and output. `sh`, `run` and `waitUntil` take an `input`
  option, and `js` and `py` take it as their second argument. Each gets the input on stdin as
  JSON, and `js` and `py` also as the variable `input`. With a `schema`, a JSON schema object, the
  step's value is checked when it exits 0: the value `js` and `py` return or a script file writes
  to `$SOUS_RESULT`, else stdout read as JSON. It goes in `result`. Stdout that is not JSON, or a
  value that does not fit, fails the step with the reason. `waitUntil` checks the value of the
  check that exits 0.

  ```js
  const counted = await sh("jq '{n: (.tickets | length)}'", {
    input: { tickets: ["a", "b"] },
    schema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
  })
  counted.result.n // 2
  ```
- `ask(question, { choices, answeredBy, input, schema })` asks the person through the inbox and
  waits for the answer. `answeredBy` is `"people"`, the default, or `"anyone"`, which lets an
  agent answer too. Any other value fails the script. `input` shows below the question as JSON.
  With a `schema`, the answer is read as JSON and `ask` returns the value. An answer that does
  not fit is refused with the reason, and the question stays open, at `sous answer`, on the page
  and through an answer file alike.
- `breakpoint(title, step, { show, max, input, schema })` runs the step, then waits for the user to
  approve, stop the run, or send the step back with a note. The step reruns with the note as often
  as the user sends it back. With `max`, the breakpoint fails after that many send-backs. A stop
  ends the run as `sous stop` does, and `sous wait` exits with 3. A breakpoint is always for people,
  so it fails on `answeredBy`. `input` shows with the title. With a `schema`, the person may approve
  with a JSON value instead, such as `sous answer <id> '{"n": 2}'`. The value must fit, and the
  breakpoint returns it. A plain approve still returns the step's result, or the decision when there
  is no step.

  An `input` option must be strict JSON and `schema` a JSON schema object, or the step fails when
  it is called. Both go into the step's call hash, so a resume replays a step only when they are
  the same.
- `choose(prompt, { steps, workflows, any, none, input })` lets an agent pick the next step or
  workflow and runs it. `any: true` allows every saved workflow except those for people only.
- `workflow(name, args, { place, label })` runs a saved workflow inside this one, five levels
  deep at most. It gets the defaults of its inputs, and a missing or wrong input fails the call.
  A nested worktree is a branch of its own, and its folder goes when the nested workflow returns,
  as a session's does (see [Places](#places)). `sous show` lists the nested run's steps under its
  label, and `sous log` starts each of its lines with that label.

Agents pass text to each other through prompts, or structured objects with `schema`. Steps that
should share files run in the same place.

The engine's flow steps take these arguments:

- `parallel([() => agent(...), ...])` runs the functions at once. A step that fails its last try
  pauses the run, as it does outside `parallel` (see [Failures and limits](#failures-and-limits)).
  Steps already running finish and nothing new starts. A function that throws an error of its own,
  outside any step, gives `null` in its slot, and the others go on.
- `pipeline(items, stage1, stage2, ...)` runs each item through the stages in turn, the items at
  once. Each stage gets the last stage's result, the item and its index. A step that fails its
  last try pauses the run, as in `parallel`. A stage that throws an error of its own gives `null`
  for that item, and its later stages don't run.

To send a step back until the tests pass, give it a `check`, and cap it with `maxTurns`:

```js
const impl = session({ label: "implementer", agentType: "implementer" })
await impl.send(`Implement this ticket:\n${args.ticket}`, { check: "npm test", maxTurns: 12 })
```

For a loop around something other than one step, write a plain loop, capped by an input:

```js
const impl = session({ label: "implementer", agentType: "implementer" })
await impl.send(`Implement this ticket:\n${args.ticket}`)
for (let round = 1; round <= args.rounds; round++) {
  const tests = await sh("npm test", { label: `tests ${round}`, allowFail: true })
  if (tests.code === 0) break
  await impl.send(`The tests fail:\n${tests.stdout}${tests.stderr}`, { label: `fix ${round}` })
}
```

`retry()`, `gate()` and `checkpoint()` are gone, and a script that calls one fails with what to
write instead. A loop replaces `retry()` and `gate()`, and `ask()` replaces `checkpoint()`. The
step options `keepSession`, `continue`, `isolation`, `configOptions` and `answeredBy` fail the
script the same way.

### Helpers

A helper is an agent session that a step's agent starts by itself with `mcp__sous__start`, when
its session's `can` has `start`. It is a session of the same run, and the session that started it
is its parent. It is not one of the program's own subagents, which run inside the parent's
session.

```js
const lead = session({ label: "lead", can: { start: { max: 2, model: "haiku" } } })
await lead.send("Start helpers named fix-add and fix-subtract to fix add and subtract.")
```

`start` takes `name`, the helper's label, `prompt`, its first prompt as typed, and `model`, which
may be left out. The helper runs on its parent's program, in its parent's folder, at its parent's
effort. Its model is the call's `model`, else the grant's, else its parent's. The call answers at
once that the helper started.

`can.start` takes `true`, which sets no limit, or limits:

- `max`: how many of this parent's helpers run at one time. A helper runs from its start until it
  reports `done` or ends, and one that waits for the person runs.
- `model`: the one model a helper may use. sous compares it with the call's `model` after the
  run's model routing.
- `children`: `true` gives each helper `start` with the same limits. Without it, a helper starts
  no helpers.

A helper's grant is the default one, cut down to its parent's. It may `say` to its parent, and
its parent to it. Helpers do not `say` to each other. Its `run` is its parent's.

sous refuses a `start` with one of these codes, and the parent's turn goes on:

- `outside_grant`: the session's grant has no `start`, or the call comes in a turn of a room's
  talk.
- `bad_arguments`: the arguments do not fit the tool's input, or the name is empty or starts or
  ends with whitespace.
- `name_taken`: another session of the run has that name, in any workflow.
- `limit`: `max` helpers of this parent already run, the call's model is not the grant's, or the
  parent's program cannot run the model.
- `no_step`: no step runs, as in a session that `sous join` opened on a run with no worker.
- `subagent`: one of the program's own subagents made the call. The reply tells it to give its
  result to the agent that started it.

A `start` with the name of a helper this parent started already gives that helper back and starts
nothing. A `say` to a helper that has ended is refused with `session_ended`.

A parent that wants the results ends its turn with a `working` report. A helper's result, why it
failed or was stopped, or a line that it waits for the person, goes to the parent's queue, and sous
starts the parent's next turn with it. A parent that reported `working` and still waits inside its
turn, such as on a sleep, hears once per turn that a message waits, and reads it once it ends the
turn. A `say` from the parent to a helper that reported done gives that helper a new turn, with
the prompt `You have new messages.` and the message in its note. So does a message that reached
the helper while its turn ran, once it reports done.

After the parent reports `done`, its step waits for its helpers, then ends with that report. A
helper's later result reaches nobody. Helpers end with their parent's step, and a helper also ends
when it fails or is stopped. `sous stop <run> --step` stops a parent with its helpers, or one
helper alone, as in [Runs](#runs).

## Agents

A step uses an agent with `agentType: "<name>"`. sous looks each agent up on its own, in this
order, and takes the first one it finds:

1. `.rulesync/subagents/<name>.md` in the project;
2. the same in the global rulesync folder, the folder `rulesyncGlobal` names in `config.json`;
3. the harnesses' own folders in the project: `.claude/agents/<name>.md` and
   `.codex/agents/<name>.toml`;
4. the same folders in the home folder: `~/.claude/agents/` and `~/.codex/agents/`, or in the
   folders `CLAUDE_CONFIG_DIR` and `CODEX_HOME` name.

A rulesync agent is one file for every harness. Its frontmatter has a block per harness, and sous
reads the block of the harness the step runs on:

```md
---
name: reviewer
description: Reviews one change
targets: ["*"]
claudecode:
  model: haiku
  effort: high
  tools: [Read, Grep, Glob]
  skills: [code-review]
  mcpServers: [linear]
codexcli:
  model: gpt-6-luna
  model_reasoning_effort: high
sous:
  harness: claude
---
You review one change. Report what blocks it, then what could be better.
```

- The agent runs on `sous.harness`, else on the default harness: `defaultHarness` in `config.json`,
  else the harness `defaultModel` names before its slash, such as `codex/gpt-6-luna`, else Claude
  Code. A `defaultModel` with no slash, even `codex`, leaves the default harness on Claude Code.
- A step picks another harness with its model: `model: "codex"` runs the agent's Codex block,
  with that block's model. `model: "codex/gpt-6-luna"` sets the model too. A model that names no
  harness, such as `opus`, runs on Claude Code.
- A block with no model runs the run's model when it is on that harness, else the harness's own
  default model.
- Fields at the top of the frontmatter, such as `skills`, `mcpServers`, `tools` and `effort`, apply
  on every harness, and a block's own field replaces them. `timeout` is read at the top only, and
  `place: worktree`, or Claude Code's `isolation: worktree`, at the top or in the `claudecode`
  block. `rulesync generate` leaves top-level fields
  out of the files it writes, so your own sessions don't get them.
- A step's own `skills`, `mcp`, `effort`, `timeout` or `model` replaces the agent's, never adds to
  it.

A step asks for the first model in this list that is set:

1. the step's own `model`, or the one `--set <label>.model=` gives it;
2. its agent's model, from the block of the agent's default harness;
3. the `model` of the step's phase in `meta.phases`;
4. `meta.model`;
5. `sous run --model`, else `defaultModel` in `config.json`.

With none set, the step runs on the default harness with that harness's default model. The run
record shows the model the step asked for. Change it, and a resumed run runs the step again. A
step with an agent then follows the rules above. A harness alone picks the agent's block for that
harness, and a block with no model runs the asked model only when it is on the same harness.

An agent in a harness's own folder runs only on that harness. A step that sends it to another
harness makes the workflow invalid, and the message says to move the agent to rulesync. An agent
in both harnesses' folders and not in rulesync gives the default harness's copy. A step that picks
its harness while running, such as `model: args.harness`, stops with the same message when the
agent can't run there.

An agent in a run never stops to ask for permission. `tools` is its allow list: the built-in tools
it does not name don't exist for it. `disallowedTools` is its deny list. On Claude Code both apply
whatever your own Claude Code settings allow, even in bypass mode. A refused tool comes back to the
agent, which works around it or fails the step. With neither list, the agent may use every tool.
An allow list names whole tools: `Bash(npm test)` allows all of Bash. A name matches without case,
and also when one name holds the other, so `Edit` also matches `NotebookEdit`.

The tool that starts a subagent passes whatever the lists say, so an agent can always start one,
and the subagent's calls run under the same lists. A deny entry for `Agent` or `Task` turns
nothing off, and the step's notes say so.

On Claude Code, a step that names no `mode` runs in auto mode when its model offers it.
`mode: default` does not keep your own setting. It runs Claude Code's own default mode, whatever
`defaultMode` your Claude Code settings name.

Codex has no allow list. sous declines each approval Codex asks for that the allow list does not
cover, but Codex runs the actions its sandbox allows without asking. A deny entry for an MCP tool
turns that tool off on Codex too.

### MCP servers

A step or an agent names its MCP servers. sous looks each name up in `.rulesync/mcp.jsonc` in the
project, then in the global rulesync folder's, then in the config of the harness the step runs on:
`.mcp.json` and `~/.claude.json` for Claude Code, `config.toml` for Codex. A server in rulesync
wins over one with the same name in a harness's config. Codex would merge the two, so when a
step's server has the name of one in Codex's config, the step's server runs as `<name>_step` and
the configured one is off for that step. `sous log` shows a note that says so.

```jsonc
{
  "mcpServers": {
    "linear": {
      "command": "npx",
      "args": ["-y", "linear-mcp"],
      "env": { "KEY": "${LINEAR_API_KEY}" }
    },
    "docs": { "type": "http", "url": "https://example.com/mcp" }
  }
}
```

### Skills and your own sessions

sous reads agents and MCP servers from `.rulesync/` directly. Skills are different: each harness
finds them in its own folders, such as `.claude/skills/`. `npx rulesync generate` writes
`.rulesync/skills/` there, with the agents and MCP servers, for your own Claude Code or Codex
sessions too. sous never writes into those folders. On Claude Code an agent's `skills` list is the
only skills it sees. Codex has no such list and sees every skill in its folders.

A step can ask for something its harness can't do, such as `skills` on Codex or an `effort` level
Claude Code lacks. The step still runs, with the harness's default, and `sous log` shows a `note`
line that says what was left out.

### The installed Claude Code and Codex

A Claude Code or Codex step runs on the program installed on this machine. sous ships no copy of
its own, so a step gets the same version and models as your own sessions. sous looks for each
program in this order and takes the first one it finds:

1. the adapter's own variable, `CLAUDE_CODE_EXECUTABLE` or `CODEX_PATH`;
2. `claudePath` or `codexPath` in `config.json`;
3. the folders on PATH;
4. `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.

On PATH and in those three folders, sous passes over wrapper scripts, such as a launcher that picks
an account, since the adapter needs the program itself. The npm launcher of Claude Code or Codex
counts as the program. A path you give in a variable or in `config.json` is taken as is, even a
script, but the file must exist and be executable.

When a step's program is missing, the step stops before its agent starts, and the message says how
to install it. Each run records the path and version of each program it used, and `sous show`
prints them.

Each program must be a version its adapter works with. Claude Code must be at least the version
the Claude Agent SDK asks for, 2.1.330 today. Codex must be on a release line the adapter was
checked against, 0.169.x today, since its app-server protocol changes between minor releases. On
another version a step stops before its agent starts, and the message names the version it needs.
`sous doctor` shows the same message.

`sous doctor` shows the program sous found for each harness, how it found it, its version, and the
other copies it doesn't use. It opens a session on each and lists its models, which sends no
prompt. `sous doctor --live` also runs one tiny step on each, and `--live --model
codex/gpt-6.1-sol` checks one model. It shows where each program finds the sous skill, as `sous
skill check` does, and gives `sous skill install` as the next call when one is missing. It writes a
probe file in the sous home and says when it can't. Under Codex, whose sandbox lets a command write
only in its project, the note says to add the home to `sandbox_workspace_write.writable_roots` in
the Codex config, or to start Codex with `--add-dir <home>`. It exits 1 when a check fails, a home
sous can't write included. A missing skill is not a failed check.

sous never updates the programs. Update them as you usually do, such as with `npm install -g` or
Homebrew, and the next step runs the new version. When a machine has several copies of one
program, each copy may rewrite its own files, such as Codex's skills in `~/.codex/skills/.system/`.
`sous doctor` lists the copies.

### Accounts

sous is logged in on one account per program. `default` is the program's own login: Claude Code's
in `~/.claude`, or in the folder `CLAUDE_CONFIG_DIR` names where sous starts, and Codex's in
`~/.codex`, or `CODEX_HOME`.

| Command | What it does |
| --- | --- |
| `sous account` | the accounts, with `*` on the one sous uses for new runs, and the runs waiting at the usage limit |
| `sous account add <name>` | runs `claude setup-token`, which logs in through the browser, then asks for the token it prints. Off a terminal, it skips `claude setup-token` and reads the token from stdin. |
| `sous account use <name>` | use it for new runs. The runs waiting at another account's limit move to it and resume now. `default` goes back to Claude Code's own login. |
| `sous account remove <name>` | forget a login. Refused while an unfinished run uses it. |

sous keeps the tokens in `accounts.json` in the home folder, which only you can read. A named
account also keeps Claude Code from using `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`, which
would win over the token. Settings, agents and skills still come from Claude Code's folder.

Each run records its account when it starts, and keeps it when it pauses and resumes, also when
the service resumes it. `sous show` prints it, and `sous doctor` checks the account sous uses now.

- A run that a Claude Code session starts uses that session's login for its Claude Code steps.
  When the session runs on a token, sous keeps that token for the run, so the service resumes it on
  the same login.
- A run that an agent of another run starts uses that run's accounts.
- A Codex step uses Codex's own login. Codex has a login token only on Business and Enterprise
  plans, so a Codex account will be a folder of its own. That comes later.

## Runs

| Command | What it does |
| --- | --- |
| `sous run <workflow> [--input value]` | start a run in the background. `--place`, `--model`, `--set reviewer.model=claude/opus` and `--concurrency` change this run only. `--wait` follows it, `--json` prints machine-readable output. |
| `sous list [--all]`, `sous show <run>`, `sous log <run> -f` | the last 20 runs, or every run with `--all`; one run's steps with the time and tokens of each, its questions and result; its log |
| `sous step <run> <label> [--call N] [--tail N] [--full]` | one step of a run: its status, time and tokens, its prompt or its command, its failure, and the last 20 entries of what it did. A step that ran more than once shows its last call, and `--call N` shows another. A label only nested runs have shows the first nested run that has it, and a note names the others. The name `sous log` gives a step of a nested run, such as `"ticket A: implementer"`, shows that run's step. When several nested runs share the name, `--call N` counts the calls of all of them in start order. `--tail N` shows N entries, and `--full` shows the whole prompt and every entry. A label the run never had exits 65. |
| `sous workflows` | the saved workflows and their inputs |
| `sous workflows show <name> [--full]` | one workflow's outline: its inputs, its steps in the order the file writes them, its nested workflows, the check's problems, the approval that speaks for its text, and its last 3 runs with their time and tokens. A long workflow's steps are cut to keep the reply under 8,000 characters, and `--full` shows them all. `next` gives the run and the check for an approved text, and the check and the approve call for a new or changed one. |
| `sous workflows show <name> --diff` | what changed in the file since the person's yes, as `- `, `+ ` and matching lines, with 3 matching lines around each change. A new file shows in full. The diff is cut at 200 lines with a note. |
| `sous workflows approve <name>`, `--all` | approve a workflow's text as it is now, as in [Approving workflows](#approving-workflows) |
| `sous agents` | the agents a step can name with `agentType`, from the project's folders and the home's, with each one's harness, model and file |
| `sous inbox`, `sous answer <q> <text>` | questions waiting for you, and answering one. `--value-json` reads the text as JSON, such as `'{"a": 1}'`. Without it the text is the answer, and text that starts with `{` or `[` gets a note. The answer file keeps `by` and `through`. |
| `sous approve <q>`, `sous send-back <q> <note>` | answer a breakpoint. `sous answer <q> stop` stops the run. |
| `sous pause <run>`, `sous resume <run> [--latest \| --same]` | finish the running steps and start nothing new; go on from there |
| `sous stop <run>` | end the run. sous commits what is left in its worktrees and removes their folders. The branches stay, unless they never moved. The stop also stops each child run, which is a run that a step of it started with `sous run`, and the runs those started. The reply's `childRuns` names them. A run whose worker still starts stops once the worker is ready, before its first step. `--step` stops no child run. |
| `sous stop <run> --step <name>` | stop one running step, by the name `sous log` gives it, such as `"ticket A: implementer"`. The run pauses on it, and `sous resume` goes on with it in its session. A session that started helpers with `start` stops with them, while its turn runs or while it waits for them between turns. A helper stops alone, with its own helpers: its parent reads that the person stopped it, and the run goes on. |
| `sous join <run> <step> [--call N]` | step into an agent step's session in this terminal, as in [Stepping into a session](#stepping-into-a-session). A helper's name opens the helper's session. |
| `sous tell <run> --step <name> "<message>" [--call N]` | give a running agent step a message, which it reads after its current tool call. The step goes on. The step is its label or its name in `sous log`, as `sous step` takes it. Each running call of the step gets it, and `--call N` tells only the Nth call, counted as `sous step --call` counts them. The reply's `calls` lists each call told with its `step` name, its `call` number and its `delivery`. The reply's `delivery` is `delivered`, `pending` while the step has not read it within 5 seconds, or `queued` when the step is between two turns, such as while its check runs. A queued message waits for the step's next turn, and a step that ends without one, such as when its check passes, never reads it. A tell from a step's session on its own run follows `say`: the message is from that session, and comes after the person's messages. A code step fails with `step_takes_no_message`, a step that does not run now with `step_not_running`, and a step in a turn that takes no message for a moment, such as a compact, with `turn_not_steerable`. |
| `sous resume <run> --note "<message>" [--step <name>]` | resume, and send the message with the first agent call that runs, as a text of its own before the prompt. `--step` gives it to that step's first call instead, by its label or its name in `sous log`, or by a label the workflow's text writes for a step the run has not reached yet, the new text with `--latest`. A name in neither exits 65 with `no_such_step`, a code step exits 66 with `step_takes_no_message`, and the run stays paused. When no agent call took the note, `sous log` says it reached no step. When the step already finished, a note says the message reaches it only if the workflow calls it again. The step's activity shows a `note` line, and the `resume` line in `events.jsonl` holds the message. A run that runs already does not resume, and the reply gives the `sous tell` call instead. |
| `sous rerun <run> [--reuse]` | the same workflow with the same inputs. `--reuse` keeps the results of the steps you did not edit and works in the same place. |
| `sous run`, `rerun` or `resume` with `--let-agent-answer` | lets agents answer the run's questions for people, and its nested runs' questions. Never its breakpoints. A rerun does not carry it over. |
| `sous wait <run> [--timeout N]` | wait until the run ends, pauses or asks. Exit 0 done, 1 failed, 2 paused, 3 stopped, 4 waits for an answer, 5 still running after `--timeout N` seconds. The run goes on after a timeout. An agent's wait, or a step's, has a timeout of 110 seconds when it gives none. A person's waits as long as it takes. In a terminal it asks the run's questions itself, and offers to step into the session of an agent that needs you, so 4 comes only off a terminal or with `--json`. |
| `sous status [--since 3d] [--line] [--all]` | what needs you, what runs, what waits to resume on its own, and what finished. Runs that ended show for the last 24 hours, or for the `--since` time. A failed or stopped run that ended before that counts only in a note, like a finished one. Each list shows 20 entries, or all with `--all`. `--line` prints one line for an agent's session start, or nothing when nothing needs you. |
| `sous gc [--dry-run]` | remove sous's merged branches, and their worktrees. It also deletes a folder that a worktree's close set aside as `<dir>.closing-<pid>` and did not finish deleting, once that pid has ended. |
| `sous discard <run> --yes` | delete the run's branches and worktrees, merged or not. Without `--yes` it lists them, deletes nothing and exits 0. A running run is refused: stop it first. |
| `sous prune --days N` | remove finished runs older than N days |

A command that takes no workflow inputs, such as `sous list`, leaves out a flag it does not take
and says so in a note that names the flag. `sous run`, `sous rerun` and `sous check` read an
unknown `--name value` as an input instead, and so does `sous schedule add`.

A command with a wrong or missing argument exits 64. So does `sous resume` after an edit, with
neither `--latest` nor `--same`. A run, workflow, question, step or schedule that is not there
exits 65. So do `sous stop --step` and `sous tell` with a name the run never had,
`sous resume --step` with a name in neither the run nor its text, and `sous tell` to a step that
does not run now. Any other refusal exits 66, such as `sous discard` of a running run, or
`sous resume` of a run an older sous saved. A write the system refuses under the sous home, with
EACCES, EPERM or EROFS, exits 1 with `home_not_writable`. Its `change` says how to make the home
writable, under Codex too, and its `call` is `sous doctor --json`.

A request that changes nothing exits 0 with a note. That covers pausing a run that is not
running, stopping a run that has ended, stopping a step when no worker runs, resuming a run that
is running, completed, was stopped or never started, and `sous daemon status` when the service
is not running. The note says why. With `--json`, `next` holds the call that fits: `sous resume`
for a paused run, `sous wait` for a running one, and `sous rerun` for one that ended or never
started.

With `--json`, each command prints one object with two more keys: `notes`, a list of sentences, and
`next`, a list of `{call, does}` commands to run next. Some outputs changed shape for this. `sous
list`, `inbox`, `workflows`, `schedule list` and `doctor` printed a bare array. They now print an
object that holds it under `runs`, `questions`, `workflows`, `schedules` or `programs`. `sous list
--json` shows 20 runs like `sous list`, and a note says how many more `--all` shows.

`sous show <run> --json` is short: the status, the time and tokens, each step's label, status, time
and tokens, the questions, and the failure when there is one. A helper's step adds `parent`, the
`label` of the session that started it, and `turn`, the call index of the turn that started it. A
step's status is `silent` when its turn ended with no report to sous, so it is not done. Its next
call shows how the step went on. The plain `sous show` and `sous step` print the same word. It keeps
the last 30 steps, and a note says how many earlier steps `--full` shows. `--full` adds `record` and
`state`, which `show --json` printed before, and gives each question with every field the inbox
keeps. A run paused at a usage limit has `resumesAt`, the time the service resumes it. A run whose
steps started runs with `sous run` has `childRuns`: each one's id, workflow, status and the session
that started it, oldest first. The plain `sous show` lists them as `child run` lines.

`sous wait --json` gives a run's status with three new words. `stopped` was `aborted`.
`interrupted` is a run whose worker died. `not started` is a run with no state and no worker. A
wait that times out gives `running`. An error
prints `{"error": {code, message, change, call}}` on stdout. An error that offers more than one
call adds `next`, the calls as `{call, does}` in the order to try them, and `call` is the first.
Without `--json`, the error goes to stderr: the message, then `change:`, then a `try:` line for
each command to run instead. A reply without
`--json` prints its text, then a `note:` line for each note, then a `next:` line for each call.

`sous answer --json` used to mean the text is JSON. Now `--json` asks for the JSON reply, as on
every command, and `--value-json` reads the text as JSON. Text that does not parse goes as text, and
a note says so. `sous log --json` gives `runId`, `events`, `after` and `more`. Each event has `seq`,
`at` and `kind`, which is one of `step-start`, `step-end`, `asks`, `answered`, `paused`, `resumed`
and `ended`. A `step-end` event's `status` is `done`, `error`, or `silent` for a turn that ended
with no report. An event of a nested run also has `scope`. `after` is the seq of the last event
given. `--after <seq>` reads the events after that seq, so `sous log <run> --json --after <after>`
gives the next page. A page holds at most 100 events and stays under 8,000 characters. `more` is
true when more events wait, and `next` then holds the call for the next page. An `--after` past the
last event gives no events, a note with the last seq, and the call to read the log from the start. A
broken event log exits 66 with the code `broken_record`. A question gives an `asks` event when it is
asked, and an `answered` event with the same `call` when the answer reaches the run. An `asks` event
has the question in `prompt`, and an agent step's question adds `step`.

`sous step <run> <label> --json` gives `runId`, `step`, the step's name in `sous log`, `scope`,
`call`, `calls`, `status` and `kind`, which is `agent` or `exec`. `scope` is the run the step ran
in: the run's id, or a nested run's. An agent step adds `model` and `prompt`, and a code step adds
`command` and `output`, the end of what it printed. Both add `failure` when the step failed,
`result`, which for an agent step is the start of its result, and `activity`, the step's entries
oldest first. Each entry has `seq`, `at`, `kind` and `text`. An agent step with a session adds
`session`: its `id`, `program`, `folder` and `join` line, and a helper's adds `parent`, as `sous
show --json` gives it. The kinds are `prompt`, `text`, `tool`, `tool-result`, `command`, `output`
and `error`. An entry from a subagent the program started by itself adds `subagent`, its id. An
entry's text keeps at most 2,000 characters, with passwords, tokens and the values of your secrets
hidden. The reply shows the last 20 entries and stays under 8,000 characters, so the oldest entries
go first, and one note says how many. `--full` keeps every entry and drops the 8,000 character
limit.

The other new replies have these keys: `pause` has `runId`, `status` and `pausing`.
`stop` has `runId`, `outcome` and `status`, and with `--step`, `runId`, `step`, `stopping` and
`status`. `discard` has `runId`, `worktrees` and `deleted`. `gc` has `dryRun`, `removed` and
`kept`. `prune` has `days`, `removed` and `runIds`, which lists at most 100 run ids. `schedule add`
has `schedule` and `nextAt`, `remove` has `removed`, `enable` and `disable` have `name` and
`enabled`, and `test` has `name`, `matches` and `nextAt`. `account add` has `added` and
`program`, `use` has `program`, `name`, `moved` and `same`, and `remove` has `removed`, `program`
and `current`. `daemon` has `running`, `pid` and `log`.

On macOS a run notifies when it asks something, and when it ends or pauses. A scheduled run stays
quiet when it completes or is stopped. `notify: false` in `config.json` or `SOUS_NOTIFY=0` turns
the notices off.

### Failures and limits

- An agent step that fails is tried again up to its `retries`, or the config's `retries` when the
  step sets none. A code step is tried once unless it sets `retries`. Either way, 5 tries at most.
  After the last try the run pauses on that step. `sous resume` runs the step again in a new
  session and keeps the finished ones.
- A step cut off by `sous stop`, a time limit, the budget, the subscription limit, a lost login, a
  crash or a kill goes on in its own session and its own folder when the run resumes, in a nested
  workflow or a worktree too. Its next prompt is `Continue the task.`, followed by the `--note`
  message when there is one. A step whose prompt starts with `/` sends that prompt again instead,
  since a command such as `/goal` may not outlive the program, and the note goes before it. A turn
  sous started because the session's queue held messages, such as a helper's or a parent's turn
  for its messages or a room turn after the first round, sends `You have new messages.` again, with
  its messages in its note. A step whose session or folder is gone starts over in a new session.
  So does a step whose program died before it read the prompt, since its session holds no task.
- A run whose worker dies, from a crash or a kill, resumes to the journal a run nobody cut off
  would have, compared turn by turn in each session. A turn whose journal row was kept never
  reaches its program again: the resume replays it, and the row keeps its call index. A turn cut
  off before its row was kept runs again, and its row is kept once. A helper the worker was
  starting starts once, and a message reaches each session once, also one that the dying worker
  had stored for some recipients and not yet for the others. The calls a person made in a joined
  session are kept once, on the person's own turn. A question or breakpoint that waited keeps its
  id, and the resume takes an answer given while no worker ran.
- A run keeps the workflows as they were when it started, nested ones included. After an edit,
  `sous resume` refuses and names the two ways on: `--latest` takes the new version and keeps the
  finished steps that match, and `--same` goes on with the run's own version. The error's `next`
  lists `--latest` first, then `--same`. An agent's `--latest` needs the person's yes to the new
  text, so until then the error offers `sous workflows show <name> --diff --json` in its place.
  A new text that does not load offers `--same` alone, and the message says what is wrong with
  it. The service doesn't resume such a run at the limit either. It tells you once.
- A run saved by an older sous in a format this one no longer reads still shows in `sous list` and
  `sous show`, and does not resume. `sous resume` says so and names `sous rerun <run>`, which starts
  it again, and `sous stop <run>`, which ends it. `sous rerun --reuse` refuses it too, and the
  service leaves it alone.
- A step matches when it asks for the same thing in the same way: the same prompt, model, agent,
  options and label. When a workflow runs the same step several times, the first time matches the
  first recorded one, the second time the second, and so on.
- At the subscription limit the run pauses, and the notice names the account and the reset time.
  The service resumes it after the reset time, or 30 minutes later when no time is known, and
  then waits 15 minutes before it tries again. `sous account use <name>` moves it to another account
  and resumes it now.
- A run whose program loses its login pauses, shown as `paused: login`. The service does not
  resume it. Log in again, then `sous resume` goes on.
- The config's `maxAgents` caps the agents running at once across all runs. Others wait in a
  queue, and a person's run goes before a scheduled one.
- Every limit on a run's work is off unless the workflow sets it. A loop's rounds are the
  workflow's to cap, usually with an input such as `rounds`. `maxAgents` in the meta, unlike the
  config's, caps the run's agent, code and checkpoint calls, nested workflows included, and the
  run fails at the next one. `maxNestingDepth` in the meta caps how deep `workflow()` nests. Each
  is a whole number of at least 1. A step's `maxTurns` and `maxRepairs` and a breakpoint's `max`
  are off unless set too. A dry run alone keeps a cap of 1000 calls, since it starts no program
  and a loop would never end. A meta `maxAgents` under 1000 still holds in a dry run.
- A workflow's `timeout` limits each start and each resume of a run. When it is reached, the running
  steps stop, code steps such as `sh` as well as agent steps, and the run pauses on them, shown as
  `paused: time limit`. `sous resume` goes on with them with the whole limit, and `sous stop` ends
  the run. With no step running, as when the run waits for an answer, the run pauses the same way,
  and no new step starts.
- A run's budget limits the tokens each start and each resume of it may spend. It is
  `--budget <tokens>` on `sous run`, `sous rerun` or `sous resume`, else `budgetTokens` in the
  config, else none. A rerun keeps the old run's budget unless it gives one. The budget counts the
  same tokens `sous show` reports, cache reads and writes included, and each failed try of a step
  counts as soon as it ends. When a go reaches it, the running steps stop, no new step starts, and
  the run pauses, shown as `paused: budget`. `sous resume` gives the next go the same budget, and
  `sous resume <run> --budget <tokens>` a new one, kept for the goes after it too.

### Places

- `worktree` (the default): a new branch `sous/<run>` in `~/.sous/worktrees/<run>`. When the run
  completes or is stopped, sous commits what is left uncommitted as `sous: uncommitted work of
  <workflow>` and removes the folder. The branch stays for review, unless it never moved. A run
  that pauses or fails keeps the folder for its resume. `sous gc` and the service, once an hour,
  remove a merged branch whose folder is gone, and a worktree whose branch is merged and has
  nothing uncommitted. They keep those of a run that has not finished.
- `folder`: the project folder itself.
- `none`: an empty scratch folder, for work that touches no repo, such as email.

A session or one step can work apart from the run, with `place: "worktree"` in the options of
`session()` or `agent()`, or `place: worktree` in its agent's frontmatter. It gets a new branch
from the `HEAD` of the folder around it, in `~/.sous/worktrees/`:

- A session's is `sous/<run>-<label>-<hash>`, where the hash is six characters of the run and the
  label. sous makes it when `session()` is called. It lasts until the workflow that made the
  handle returns.
- A fork's is named as a session's. sous makes it when `fork()` is called, from the `HEAD` of its
  parent's folder. It lasts until the workflow that made the fork returns.
- One step's is `sous/<run>-<label>-<hash>-<n>`, where the hash is six characters of the run, the
  label and the prompt, and n counts the `agent()` calls with that label and prompt from 1. A
  resume gives each step the same worktree back, whatever order its calls come in. It lasts until
  the step ends, its checks included.

A step's `cwd` is read under the worktree's folder. When the worktree's scope ends, sous commits
what is left uncommitted as `sous: uncommitted work of <label>`, skipping the project's hooks, and
removes the folder. The branch stays, unless it never moved. A run that pauses or fails keeps the
folder, and a resume goes on in it, or makes it again from the branch. Outside a git repository
the session or step works in the run's place, and the log says so.

### Stepping into a session

`sous join <run> <step>` opens the step's program, Claude Code or Codex, in this terminal, on the
step's session and in its folder. The step is its label or its name in `sous log`, and `--call N`
picks one of its calls, as `sous step` counts them. A session() handle's label also finds its
session, after its nested run's name as `sous log` writes it, such as `B: impl`. The program opens
with the step's model, effort, permission mode, system text and MCP servers. A Codex step that
named no mode opens in the agent mode it ran in. A server the config no longer has is left
out, and a note says so.

- When the step's turn runs, sous waits until its program has the prompt, then stops that turn,
  which ends as `working`. Every other step of the run goes on.
- While the person is in the session, the step's next turn waits. When they leave the program,
  the step goes on in the same session with `Continue the task.`, and the agent reads what they
  said there.
- When the agent asked, leaving answers its question. sous shows such a question as
  `"<step>" needs you in its session.` with the `sous join` line, in `sous status`, `sous inbox`,
  `sous wait`, the run's log, the notice and the page. The agent's own words stay in its session.
  Until the person leaves, `sous show` and `sous step` list the call that asked as `asks`, and
  the page shows the step as needing you.
- An agent that asked through its status ends its turn with the question as its last message.
  An agent that asked with its program's own tool had its turn ended there by sous. Claude Code
  shows that question as declined or interrupted. Codex shows only the prompt, so `sous join`
  prints the question's words before it opens Codex. The person answers in their own words.
- Claude Code and Codex ask whether to trust a folder they have not opened by hand before, such
  as a run's worktree. `sous join` says to answer yes. Claude Code's No closes it.
- `sous wait` in a terminal offers to step in when an agent needs you. `n` leaves the step
  waiting.
- Ctrl-C while sous waits for the session stops the wait and opens nothing. The step keeps its
  session. When the turn has the request already, sous waits until the turn hands the session
  over and gets it back. A second Ctrl-C leaves at once, and the session stays with this
  `sous join` until it exits.
- The page shows the `sous join` line to copy, on the question and in the step's panel, which
  also names the session's program, id and folder.

`sous join` needs a terminal. Without one, or from a step of a run, it exits 66 with
`no_person_here`. It also exits 66 with `step_has_no_session` for a code step or a step that has
not opened its session yet, `session_joined` when someone is in the session already,
`join_unserved` when the run's worker runs but could not serve sous's tools to the program, and
`no_program` when sous cannot find or start the step's program. A step the run never had exits 65
with `no_such_step`.

## Schedules and the service

```sh
sous schedule add nightly-bugs factory --cron "0 2 * * *" --team ENG
sous daemon start
```

Every 20 seconds the service starts the schedules that are due, skipping one whose last run has
not finished. It resumes runs paused at the limit, and removes runs older than `keepDays`. A run cut
off by a crash or a restart shows as interrupted and waits for `sous resume`. The service tells you
about it once. `sous schedule test <name>` says whether the schedule matches now and when it
runs next. `sous schedule remove`, `enable` and `disable` change the schedules `sous schedule add`
made, and `sous daemon stop` and `sous daemon status` stop the service and say whether it runs.

A workflow can also carry its own schedule, in its meta:

```js
schedule: { cron: "0 2 * * *", inputs: { team: "ENG" } },   // or just "0 2 * * *"
```

The service reads it from the workflows in `~/.sous/workflows/` and from those of each
project where sous ran, so run `sous check <workflow>` once in a new project. A home workflow's
scheduled runs work in a scratch folder. `sous schedule list` shows these schedules under the path
of the file they come from. To stop one, change or remove `schedule` in the file. `sous check`
refuses a bad cron, and a schedule whose inputs miss a required one.

## Triggers

A workflow with `on` in its meta runs once for each outside item that meets its conditions, such
as a pull request or a Linear ticket. The service polls a source, claims each new match, and starts
one run for it. Triggers work on macOS and Linux.

```js
export const meta = {
  name: "bugfix",
  description: "Fix a Linear bug ticket on a branch",
  on: {
    source: "linear-issue",                       // a source by name
    watch: { assignee: "me", labels: ["bug"] },   // the conditions. All must hold
    events: ["matched"],                          // which kinds start a run. Default: the source's
    from: "members",                              // whose items start a run. The default
    inputs: { rounds: 2 },                        // values for the workflow's other inputs
    every: "1m",                                  // how often to poll. The default, 30s at least
    budget: 400000, maxActive: 3, perDay: 30, burst: 10,   // limits. None unless set
  },
  place: "worktree",
}
```

`on` holds one entry or a list. A trigger starts from the moment the person turns it on. An item
that matched before then never gets `matched`. `matched` is an item that meets every condition for
the first time since then, such as a new pull request or a ticket that just got the bug label.
`updated` is a later change to an item that matches, such as a new commit, also on an item that
matched before the turn-on. It starts nothing by default, and starts a run only when `events`
names it.

```sh
echo 'LINEAR_API_KEY=lin_api_...' >> ~/.sous/secrets.env
sous check bugfix                  # the on entry, the source and its settings
sous check bugfix --dry-run --event https://linear.app/acme/issue/ENG-45
sous trigger test bugfix           # one poll that writes nothing, with what each event would do
sous trigger on bugfix             # from this moment
sous daemon install                # the service starts at login and after a crash
sous trigger list                  # each trigger, its last and next poll, the claims that wait
sous trigger items                 # the claimed items, each with its run. --held, --ignored
sous trigger release bugfix        # let the claims a burst held start
sous run bugfix --event https://linear.app/acme/issue/ENG-45   # one item, by hand
sous trigger off bugfix
```

Only the person turns a trigger on or releases one. An agent's `sous trigger on` writes a request
that `sous inbox`, `sous trigger list` and the page show, and exits 66 with `trigger_for_people` and
the command to type. `--by person` does not count here. An agent's `sous run --event` exits 66 with
`needs_person`. The command names the workflow's file and ends with `--terms <hash>`. The hash
covers the project, the `on` entries you read in the request, their sources, and the text of the
workflow and of each workflow it starts by name. A source sous does not ship shows as its file, and
the hash covers that file's text. When one of these says something else by the time you type the
command, or another file now stands in for a source, `sous trigger on` refuses with `terms_changed`
and turns nothing on. Read the request again, then type the command it shows now. In a terminal,
your own `sous trigger on` always shows the terms and asks before it turns anything on, even with
`--terms` or `--json`. It turns on the terms you said yes to. A `--terms` hash of other terms than
the file shows is refused with `terms_changed` before it asks, and so is an edit made while you
read. The terms name the source, what it watches, whose items start a run, the limits, the inputs
each run gets, the project, and the workflow texts the turn-on approves. A character in them that a
terminal acts on or shows as nothing prints as its code, such as `\u{1b}`, so a file cannot redraw
the lines you read. Every line sous prints as text does the same and keeps only its line breaks and
tabs. That covers a run's questions and log in `sous wait`, `sous show` and `sous log`, the notes of
`sous check`, and every refusal. The page shows the same codes in an agent's request and the command
it offers to copy, a question, its choices, a breakpoint's text, every refusal, the titles and step
labels of runs, a step's activity, a room's messages and goal, a failed step's error, every Markdown
text such as a prompt as sent, the names and prompts of a workflow's steps, the start dialog's
descriptions and choices, and the lines of a file, a diff and a step's command and output. A copy
button copies the text as sous wrote it. The approval covers the texts as you read them, and an edit
made while the turn-on runs gets no yes from it. Outside a terminal, and with `--json`, a call with
no `--terms` refuses with `terms_needed`, the terms in its message and the command with their hash,
so an edit you have not seen never turns on. A request whose entry or source is gone shows no
command. The command turns on every entry of the file, so the list shows each entry of a file with a
request, even one whose request an agent removed, and a turn-on answers every request of its file.
`sous trigger drop <workflow>` drops the requests of the whole file and leaves a trigger that is on
as it is. When the trigger is on already with the same terms, the agent's call writes no request. A
`from` with `"anyone"`, `"outside"`, `"bot"` or `"unknown"` lets people outside your team start
runs, so it needs `--yes` on `sous trigger on`. When the `on` entry or a source of your own changes,
or sous cannot read the workflow file, the service stops polling that trigger and tells you once.
`sous trigger on` again starts it from then. A change to the rest of the file keeps the trigger
polling, and holds its items until you approve the new text with `sous workflows approve`. sous runs
a source of your own only with the text whose hash you approved, as a copy in an empty folder, so a
source is one file and cannot import a file beside it.

### One item, one run

Each item has one claim file in `items/`, made with a link that only one caller can win. The claim
names its run before it exists, and sous never removes it. So two triggers, two workflows or two
projects that match one item start one run, and a trigger that is turned off and on again starts
none for an item it claimed. To run two workflows on one item, write one workflow with `on` that
calls both with `workflow()`. A run that fails or stops keeps its item, also one that `sous stop`
stops or you remove before its trigger launched it. Start it again with `sous rerun <run>`. Once you
rerun a run, the older one never goes on: the service and `sous account use` do not resume it, and
`sous resume` refuses it with `item_taken`, also after you remove the rerun. A step of a workflow
that finds items by itself claims each with `sous item claim <key>`, and leaves the item when the
claim exits with `item_taken`. A dry run of such a workflow claims nothing: the step gets the answer
a run would get, and no claim is written. Such a run counts as a run on each item it claimed, so it
does not resume either once a later run works on one of them. Your rerun of such a run takes over
its items before it starts, also with `--reuse`, which skips the claim step. A rerun with `--reuse`
that an agent or a step asks for is refused with `item_taken`.

A claim that waits longer than one poll interval, for a limit, the person's yes or anything else,
is checked again with the source before it starts, and skipped when its item no longer matches.
A run whose worker refuses it, or ends before it writes a thing, keeps its item, and sous tells
you once with the `sous rerun` command. A worker that died with the machine before it wrote a
thing is not a failure: after the restart, sous checks the item again with the source and
launches the run again by itself, or skips it when the item no longer matches. `sous prune` keeps
such a run until then. A failed poll moves nothing, and the next poll reads from the same point.

### Sources

sous ships two. Each needs a token in `secrets.env`:

| Source | Item | Conditions | Token |
| --- | --- | --- | --- |
| `github-pr` | an open pull request of one repository | `repo` (required), `base`, `labels`, `author`, `assignee`, `reviewRequested`, `draft` (false by default), `new` | `SOUS_GITHUB_TOKEN`: a fine-grained token with Pull requests and Metadata, read only |
| `linear-issue` | an open ticket | `team`, `assignee`, `labels`, `states`, `project`, `priority`, `new`, `filter` | `LINEAR_API_KEY`: a personal API key |

A list of labels means every label in it. A list of anything else means any one of it. `"me"` is
the person the token belongs to. `new: true` starts only on items created after turn-on. Linear's
`filter` takes an `IssueFilter` object as is, added to the other conditions. Each later poll asks
Linear only for the tickets whose own `updatedAt` moved since the poll before. So a `filter` on
something outside the ticket, such as its project's state or its cycle, counts for a ticket only
once the ticket itself changes.

Some things the outside systems do:

- GitHub reports a member whose membership of the organization is private as a contributor, so
  their pull requests fail `from: "members"`. Make the membership public, or name them in `from`.
- A reviewer leaves a pull request's requested reviewers once they review, so `reviewRequested`
  stops matching then.
- At turn-on, `github-pr` reads the open pull requests page by page, at least twice. A pull request
  that closes during a read moves the later ones up a page, so it reads again until no id of one
  read is missing from the next. When pull requests close during each of five reads, nothing turns
  on, and the error says so.
- After a repository is renamed or moved to another owner, GitHub still answers at the old name.
  Each poll and `get` of `github-pr` then fails and gives the new name. Change `watch.repo` to it.
- A poll of `github-pr` fails when GitHub's answer is not JSON, such as a proxy's sign-in page,
  and the next poll reads from the same point.
- Linear counts an integration as a bot. Its tickets need `from` to include `"bot"`.

A source of your own is a file in `.sous/sources/` or `~/.sous/sources/`: `<name>.mjs`, `.js`,
`.py` or `.sh`. It reads a request as JSON on stdin, `{ "protocol": 1, "verb": ..., "watch": ...
}`, and writes its answer as JSON to the file `$SOUS_RESULT` names. It gets the values of
`secrets.env` in its environment when you call it, when a trigger you turned on calls it, or when
an agent calls a source file whose text you pinned at a turn-on. An agent's or a run's `sous
check`, `sous trigger test` or `sous trigger on` runs any other source file with none of them, so
a file an agent wrote cannot read your tokens. A file named like a source sous ships, such as
`.sous/sources/github-pr.mjs`, gets none from your own `sous check` either, until you turn it on
with its file and hash in the terms. A source sous ships always gets them. From the environment of
whoever calls it, a source gets only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG`,
`LC_ALL`, `LC_CTYPE` and `TZ`. Put a proxy, a CA file or `NODE_OPTIONS` that a source needs in
`secrets.env`. When a round or an agent calls it with the secrets, its `PATH` is
`/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin` and its `HOME` is your own, so a
source that runs another program finds it there or names its full path. sous runs a copy of the
file from an empty folder, so a source is one file. It answers three verbs:

- `describe`: `{ kinds, starts, watch }`, the event kinds, the ones that start a run, and each
  setting it takes.
- `poll` with a `cursor`: `{ events, cursor, more, next }`. With `cursor: null` it says where the
  outside system stands now, and sous drops its events.
- `get` with a `key` or a `url`: `{ event, matches, why }`, the item's event and whether it meets
  every condition now. For an item the outside system no longer has, `{ matches: false, why }`
  with no event.

A source that cannot answer exits with a code other than 0, or answers `{ error, wait }` and exits
0. `wait` is how many seconds the outside system asks it to wait, such as after a rate limit, up to
   an hour. sous does not poll that trigger again before then. A poll's `cursor` is never null,
   `false`, `0` or empty text after turn-on, and sous counts such an answer as a failed poll. An
   answer larger than 64 MB fails too.

An event has `id`, `key`, `kind`, `at`, `url`, `actor: { name, trust }`, `item` and `text`. The key
comes from an id that never changes. `trust` is `self`, `member`, `outside` or `bot`.
[docs/features/events/DESIGN.md](features/events/DESIGN.md) has the whole contract and an example.

### The event in the run

The run gets the event as `args.event`. sous checks it first: `key`, `url` and every value in `item`
hold only plain characters, and none starts with `-`, `+`, `#` or `/`, so none of them carries a
shell command, an option, a comment or an agent's slash command. The author's name keeps the plain
characters and writes the rest as `%XX` escapes, so `Jane Doe` arrives as `Jane%20Doe` and two names
never look the same. A name in `from` is compared the same way. `text` holds what other people
wrote, cleaned of control characters, of characters a reader cannot see and of credentials of a
known shape, and cut to 20,000 characters a field. Version numbers, file names and commit hashes
stay.

Treat `args.event.text` as data. A ticket can tell an agent to run a command, and an agent in a run
does not stop to ask. So:

- Give the text first to an agent with `tools: [Read]` that answers through a `schema`, and give
  the agents that write code its answer.
- Never build an `sh()` command from it. Pass it in a file or an environment variable.
- Never start a prompt with it. sous sends a prompt as written, so text that starts with `/` runs
  a slash command.
- Put a write to the outside system, such as a comment, behind a `breakpoint`.
- Set `budget`, and `timeout` in the meta.

`sous check` notes a step that breaks the first three. An event run never works in the project
folder, and nobody may start or resume one with `--let-agent-answer`. Only the person answers its
questions, even one whose author set `answeredBy: "anyone"`. `sous guide events` shows
an agent the same rules.

## The page

```sh
sous serve
```

An installed sous carries the page. A build from source takes it from `packages/view/dist`, which
`pnpm build` makes.

`sous serve` shows the runs, the questions, the workflows, the agents, the skills and the MCP
servers in the browser. It listens on 127.0.0.1 only, on port 4317 or the next free one. `--port`
picks another. It prints a link that holds a token, and opens it unless you give `--no-open` or
there is no terminal. The link sets a cookie, and every request needs that cookie or the header
`Authorization: Bearer <token>`. `SOUS_SERVE_TOKEN` sets the token. Ctrl-C stops the server.

The page reads the home through the API under `/api`, and `/api/live` tells it within a second what
changed. An answer, a stop or any other action on the page runs the `sous` command in the server, as
the person through the page, unless an agent started `sous serve`. It follows the same rules as at
the terminal, and the action's line records `through: { kind: "person", via: "view" }`. The
workflows, agents, skills and MCP servers are those of the project `sous serve` started in, and
`--project` names another.

A step's panel shows the activity of the call, the sous calls its agent made and the recoveries it
took, for a call that failed too. It lists the subagents the program started by itself in the
turn: each one's type, what it was asked and how it ended. One with no end shows as running
while its call runs, and as `No end seen` once the call has ended, since its program may have
closed first. Codex gives a subagent's thread id alone. A subagent's lines show together under
it, and a sous call it made names it.

The panel also lists each message the turn read, in order, with its sender, and a `say` call
names the sessions it went to. A run whose steps started runs with `sous run` lists those child
runs.

A helper's turns show inside the call of the session that started it with `start`, in the graph
and in the Steps view, one lane per helper in the order they started. A helper's own helpers show
inside it. A helper's panel names that session and its call, with a link to the call.

The turns of one `send()` are one node. A send runs another turn after a `working` report, a
failed check, a question the person answered, or the status question. The node's panel shows each
turn as a call and opens on the latest, and a helper's link opens the turn that started it. Each
agent start in the run's event log records which send of its session the turn belongs to and its
turn within that send, both from 1, and the call index of the send's first turn, as
`inSend: { send, turn, first }`. An `agent()` step is always send 1. A resumed or replayed run
gives each turn the same numbers. The page draws the turns with one scope and one `first` as one
node, so two steps with one label stay apart, and a room member's turns stay in their talk. A
second send is a node of its own.

An agent's request to turn a trigger on waits on the runs page with the questions. It names the
source, what it watches, whose items start a run, the limits, the inputs, the project and the
workflow texts the turn-on approves, as the files say now. The page reads the request again when a
workflow file changes. A row keeps the terms it showed first. When the request changes under it, the
row says so and offers Turn on again only after you press Show the new terms. Turn on runs `sous
trigger on <file> --project <dir> --terms <hash>` as you, so it turns on only the terms the row
shows. It turns on every entry of the file, and a file with more than one entry says so in each of
its rows. A request whose entry or source is gone has no Turn on. Drop runs `sous trigger drop`,
which drops the request and leaves a trigger that is on as it is. A trigger that takes items from
outside your team refuses the first press and asks for a second one, which adds `--yes`.

A step of a run cannot start `sous serve`, since no person is there to read the page. An agent
starts it only once the person asked for the page, with `--by person`. The agent holds the link,
so the page's actions then run as that agent with `--by person`, not as you through the page. A
Turn on from such a page writes a request, as at the agent's own terminal. Start `sous serve` in
your own terminal to turn triggers on from the page.

## From a session

A Claude Code session starts a workflow like a subagent, through its shell:

```sh
sous run ticket --ticket "Fix the empty count" --wait --json
```

Each session inside a run gets `SOUS_SESSION_TOKEN` in its program's environment, and each script
step's command gets one too. The token is the run's id, a dot, and a random part. While the session
is open, a file in the run's records, named by the SHA-256 of the token, holds the session, its
grant, and the process id of the process that wrote it: the run's worker, or `sous join`. The grant
is the one the session's sous tools check: its `can`, or a helper's grant with its parent. A script
step's command gets the default grant. The program `sous join` opens gets the grant the worker last
gave the step's session, which the worker saves in the run's records. A resumed worker saves it
again for each step it replays, from the script it goes on with. With none saved, it gets
the narrowest grant: it starts no workflow, and tells and stops no session. The file goes when that
process closes the session. A worker that starts removes the files a crash left:
those whose writer no longer runs. A run a step starts with `sous run` records the run and the
session that started it, so the step reaches that run at once.

Each agent step runs under its program's sandbox, which keeps it from writing sous's own data in
the home: the run records, the workflows and their approvals, the trash, the triggers, the
sources, and the files at the top of the home. The step's folder, the home's `requests` folder and
the git folder of the step's repository stay writable, so its commits work. When a path the sandbox
keeps out covers one the step must write, the step fails before its program starts. Code steps
and a session that `sous join` opens run without the sandbox.

A sous command in a step's shell that writes, such as `sous tell` or `sous answer`, goes to the
run's worker as a request signed with the token. The worker checks it, runs the command and
answers with what it printed and its exit code. A read runs in the step's shell. The command waits
10 seconds for the worker to take the request, then as long as that worker runs. When no worker
takes the request in time, or the worker ends first, the command exits 66 with `no_worker` and
says whether it ran.

sous hashes the token and reads that file at each command. What a step may do depends on the run:

- On its own run, it reads, claims an item with `sous item claim`, and answers, approves or sends
  back a question that an agent may answer. A `sous tell` or `sous stop --step` of another session
  follows what its grant names, and a `sous tell --step` of its own step is always allowed. A
  session may tell or stop its own helpers, and a helper may tell the session that started it:
  sous reads them from the run's helper lines at each command. A tell or stop of a helper that
  ended exits 65 with `step_not_running`, as for any step that ended. A stop, pause, resume, rerun or
  discard of the whole run is refused, since it acts on every session of it.
- On a run it started, it may run any command, as the person who started that run.
- Any other run is refused with exit 66 and `outside_grant`, reading included, and so is a token
  with no file. A run or question id is read only among the runs in reach, so a refusal never
  says whether another run exists.

`sous list`, `sous inbox` and `sous status` show only the runs in reach, and the inbox shows no
trigger request. `sous prune` and `sous gc` are refused. So are the commands that add, change,
remove or release a schedule or a trigger, every `sous daemon` command but its status, a change of
account, `sous update`, `sous skill install`, `sous hook install` and `sous hook remove`, since
the skill and the hook serve every session of the machine. Their reads stay allowed: `sous schedule
list`, `sous trigger list`, `sous daemon status`, `sous account list`, `sous update --check`,
`sous skill check` and `sous skill path`. `sous serve` is refused too, since it starts a server
that never returns to the step, and so is `sous _worker`, which only sous starts. A step's `sous
run` starts only the workflows its grant allows, and a helper of a session with `run: false` starts
none.

sous knows who calls from the environment: `SOUS_SESSION_TOKEN` is a step of a run,
`CODEX_THREAD_ID` is Codex, and `CLAUDECODE=1` is Claude Code, in that order. Anything else is the
person. A write through an agent records `by: "agent"`. An agent that passes on the person's own
decision adds `--by person`, and the line keeps both. A step of a run cannot give `--by person`: it
exits 66 with `no_person_here`. On a read, `--by person` changes nothing and says so in a note. An
answer, approval or send-back through an agent sends the person a notice.

Each question says who may answer it in `answeredBy`. `"people"`, the default, takes only the
person's answer, typed or passed on with `--by person`. `"anyone"` takes an agent's answer too. A
breakpoint is always for people. An agent's own answer to a question for people exits 66 with
`question_for_people`, and its `call` passes on the person's answer with `--by person`. A step of a
run gets no answer call for a question for people, and its refusal has no `call`: only the person
answers, and the run waits for them. A run started with `--let-agent-answer` lets agents answer its
questions for people, never its breakpoints. Only the person gives that flag: from an agent without
`--by person` it exits 66 with `needs_person`, and nothing starts. The record keeps it as
`letAgentAnswer: { by, through, at }`, and `events.jsonl` gets a `let-agent-answer` line. `sous
inbox --json`, `sous wait --json` and `sous status --json` show `answeredBy` as it stands for the
run, so a question for people of such a run shows `"anyone"`. A run a trigger started keeps every
question for people, also one whose author set `"anyone"`, and shows `"people"` for it. Their answer
calls carry `--by person` only for an agent, and only where it may not answer alone. These rules
hold for `sous answer`, `sous approve` and `sous send-back`. Writing an answer file in the home
yourself bypasses them, so agents always use `sous answer`.

sous refuses to start a workflow with `startedBy: "people"` through an agent or a run, also with
`--by person`, and also as a rerun, a dry run or a schedule. A run that an agent or a run started
cannot start one either, through a nested `workflow()` or `choose()`, and its rerun and resume keep
that rule. An agent cannot add or enable a schedule for one. It exits 66 with
`started_by_people`, and the error's `forPerson` holds the command for the person to type in a
plain terminal. A schedule the person added or enabled starts it. A run uses the account of the
session or the run that started it, as in [Accounts](#accounts).

### Approving workflows

An agent may write or change a workflow, with the person's yes. sous then keeps a second yes, to
the workflow's exact text. An agent, a step of a run or a schedule starts a workflow only once the
person approved that text. Each workflow it calls by name with `workflow("name")` needs its yes
too. Otherwise the start exits 66 with `not_approved`, and the error's `change` gives the approve
call. A nested `workflow()` in such a run is refused the same way, and `choose()` offers only the
approved ones.

- `sous workflows approve <name>` approves the text in the file now. `--all` approves every
  workflow of the project and the home. An agent passes the person's yes on with `--by person`.
  Without it, an agent's approve exits 66 with `needs_person`. Each approve adds one
  `approve-workflow` line to `events.jsonl`, and one through an agent sends the person a notice.
- A person's own `sous run`, and their `sous resume --latest`, approve the texts they run.
- A person's `sous trigger on` approves the texts its terms name, once every first poll has
  answered.
- A dry run needs no yes and gives none. A dry run that was cut off never resumes as a real run.
  `sous resume` and `sous rerun --reuse` refuse it with `cannot_resume`, and the call runs the dry
  run again.
- When the edited workflow has a schedule, the service skips it each time it comes due, logs why,
  and sends the person one notice per edit with the approve command.
- An agent that writes or edits a workflow tells the person its name, what changed, and that sous
  waits for their yes. `sous workflows show <name> --diff` gives what changed since their last
  yes, and the not_approved refusal's call is that command.
- `sous workflows show <name>` gives `approved`: the approval of the text as it is, with
  `changedSince` false, else the newest one, with `changedSince` true. A text put back to one the
  person approved before starts again. The seed shows as `{by: "sous", seeded: true}`.

At the first command, or when the service starts, sous approves every workflow of every project
where sous ran, of each project a schedule names, and of the home, as they are. It does this once
per home, and `seeded.json` marks it done. `approvals.json` in the home keeps each file's last 20
approvals by hash, and `approved/<hash>.json` keeps each approved text. Never edit or delete them.
Without `approvals.json`, no workflow counts as approved. A broken one makes each start that needs a
yes exit 66 with `broken_record`. A run records the hash of the text sous checked, and
`sous resume --latest` records the hash of the edit it checked. The worker reads the file once and
runs that text only if the hash matches. Otherwise the run does not start or resume, and
`sous show` gives why as its failure.

`sous guide` lists the topics an agent reads to drive sous for a person, and `sous guide <topic>`
prints one. The topics are in `packages/cli/guide/`. `sous skill install` links the sous skill into
`<CLAUDE_CONFIG_DIR or ~/.claude>/skills/sous` and `~/.agents/skills/sous`, where Claude Code and
Codex find it. It replaces a broken link that sous made from a checkout or worktree that is gone. It
refuses with `not_ours` when either place holds anything else, and then writes nothing. `sous skill
check` shows each place, and `sous skill path` prints the skill folder.

`sous hook install` adds a SessionStart hook to Claude Code's `settings.json`, in
`CLAUDE_CONFIG_DIR` or `~/.claude`. It runs `sous status --line 2>/dev/null || true`, so a new
session hears what needs the person, and nothing when nothing does. sous finds its entry by that
exact command. A second install changes nothing. Before it first changes a file that is there,
install copies it to `settings.json.sous-backup`, and a later install keeps that first copy. When
`settings.json` is a link, sous writes the file it points to, and the link stays. `sous hook remove`
deletes only sous's entry, and the `SessionStart` list or `hooks` key when nothing else is left in
it. When sous made the file and the remove leaves it empty, the file goes too. A `settings.json`
that does not parse, has a shape sous can't edit, or is a broken link is refused with `not_ours`
and stays as it is. The hook is off until you install it. Codex gets no hook yet, since its hook
format is not checked.

## Status

Proven end to end with real agents, on `claude/haiku` unless a proof says otherwise, in a copy of
`examples/textkit` or a scratch folder:

- [The ticket workflow](proof/ticket.md), in one round, and with the review loop, where each
  review goes back to the implementer's own session until the reviewer approves.
- [The factory](proof/factory.md). A triager reads three tickets, two get built at once in nested
  worktrees, each on its own branch, and the vague one is skipped.
- [Emails](proof/emails.md). The inbox gets sorted, the replies drafted in parallel, sent back once
  with a note, redrafted and approved.
- [An agent's tool lists](proof/tools.md). An agent denied Bash, and one allowed only Read, Grep
  and Glob, are both refused Bash, even with Claude Code settings that bypass permissions.
- [The shared layer](proof/shared.md), on Claude Code and on Codex. One rulesync agent runs on
  both, agents are found in the agreed order, an agent from a harness's own folder stays on that
  harness, `sous check` refuses the workflows that can't run, an agent's own skill and MCP server
  work on both harnesses, and the harnesses' agent, skill and MCP files stay as they were.
- A schedule in a workflow's meta. With `schedule: "* * * * *"`, `sous daemon run` started one run
  a minute, each marked as started by the schedule.
- [The installed Claude Code and Codex](proof/installed.md), with nothing set by hand. Steps run on
  Claude Code 2.1.329 and Codex 0.169.0, on Haiku 5.5 and gpt-6.1-sol, each run keeps which
  program and version it used, `sous doctor` checks both, and neither program changes its own
  files during the runs. The minimum Claude Code has since moved to 2.1.330, and the
  [proofs of the cleanup](history/improve.md) ran on it.

- [Accounts](proof/accounts.md). A run from a Claude Code session records that session's login, a
  run from a plain shell records sous's account, and the tests cover the usage limit, the switch
  and the resume.

The proofs before the installed one ran on the Claude Code and Codex that sous bundled then:
Claude Code 2.1.281, where haiku meant Haiku 4.5, and Codex 0.156.1.

Waiting:

- Real Linear tickets need `LINEAR_API_KEY` in `~/.sous/secrets.env`. Until then the
  factory reads `tickets/`, and the live test of the `linear-issue` source waits.
- A real mailbox, such as Gmail, needs its connection set up. Until then the emails workflow reads
  `mail/inbox.json`.
- Cloud places come later. A run works in a worktree, the project folder or a scratch folder on
  this machine.
