# Teams: a simpler sous

This describes sous before the step model. `docs/features/steps/DESIGN.md` describes sous now.

Status: the `sous` command since the switch on 2026-12-04. Steps 1 to 4 are built, and so is
step 5 but for its real run on a real repository. That run of `implement-ticket` and the week of
use, two of the proofs that choice 2 of 2026-12-03 names, are still to do.

It was built as `sous2`, in `packages/engine2` with its home in `~/.sous2`, and renamed `sous` at
the switch. The dated "Decided" sections keep the old names.

## Why

The first real runs of sous, on 2026-12-02, went badly. One run of `implement-ticket` on one
ticket:

- started 514 steps, of which 484 were shell commands and 30 were agent turns;
- used 36.7M tokens, and sous could not say which step used them;
- printed 266 lines in `sous show` and drew a graph with a node per shell command;
- ended with an agent that knew the cause of a failure (a missing credential) and could only
  report "stuck", because the workflow kept sending it the same output.

Two reruns then crashed, and a third fed an agent stale test output. The causes are in
`sous-issues-2026-12-02.md`. They share one root: a workflow is a JavaScript program. sous has to
replay the program to resume it, approve its text before it runs, read its syntax to draw it, and
force answer formats on agents so that code can branch on them.

This design removes the program. Agents decide the flow.

## The model

A **run** is a team of agent sessions working on one brief, in one place.

- A **member** is one agent session with a name, such as `implementer`. It is a real Claude Code
  or Codex session. A person can watch it and step into it.
- A **message** goes from one member to another. The run's state is its list of messages, in
  order. Nothing else is replayed or rebuilt.
- A **handoff** is the message that passes the work on. An agent sends it by calling one tool,
  `handoff(to, message)`. The message is free text. The call ends the agent's turn.
- A **route** says which members a member may hand to. A route can carry a **command**: a shell
  command that runs when the handoff is called.
- The **person** is a member. Any agent can hand to the person, and the person can send a message
  to any member at any time.
- **done** ends the run. The message handed to `done` is the run's result.
- A **helper** is a session a member starts by itself for a side task. Its handoff goes back to
  the member that started it.
- The **brief** is the run's task as the person wrote it. Every member gets it.
- The **notes** file, `.sous/notes.md` in the run's folder, is shared by the members. They write
  decisions and assumptions there, and each later member reads it.

### The rules of a turn

1. A member gets a turn when a message waits for it and it has no turn running.
2. Its prompt is the brief (on its first turn), then the messages that wait for it, as written.
3. Work moves only when the agent calls `handoff`. When a turn ends without the call, sous sends
   `Continue, or hand off when you are done.` in the same session. sous never guesses that an agent
   is done.
4. `to` may be left out when the member has one route.
5. When the route has a command, sous runs it at the call. If it fails, the agent gets its output
   as the tool's reply and goes on in the same turn. If it passes, the handoff goes through, and
   the command's output is added below the message.
6. A handoff to a member outside the routes is refused, and the reply names the routes.

### Without a person

A run started with `--hands-off` has nobody to ask.

- A handoff to the person is answered at once: `Nobody is available. Decide yourself, write what
  you assumed in the notes, and go on.` The run's result lists what the notes say was assumed.
- A route marked `approval: true` is different. The author says a person must approve it, such as
  before sending emails. A hands-off run parks there until the person comes back.
- `--overseer <agent>` names an agent that answers in the person's place. It never approves a
  route marked `approval: true`.

## Three sizes of run

```sh
sous run "Fix the flaky date test"                      # one session
sous run --team implementer,reviewer "Fix the date bug" # agents you already have, no file
sous run implement-ticket --ticket IE-323               # a saved workflow
```

- **One session.** The prompt goes in as typed, in a new worktree. The run ends when the agent
  hands off to `done`.
- **A team from names.** The names are agents in `.claude/agents/` or `.codex/agents/`. The order
  is the default route: each member hands to the next, and the last hands to `done`. Any member may
  also hand to any other member or to the person.
- **A saved workflow.** A file in `.sous/workflows/`, for what the first two cannot say: a command
  on a route, a fresh session for each handoff, or a member that may reach only some others.

## The workflow file

A workflow is a Markdown file. Its frontmatter declares the team, and its body is the brief.

```markdown
---
name: implement-ticket
inputs:
  ticket: { type: string, required: true }
place: worktree
start: test-writer
team:
  test-writer:
    to: [implementer]
  implementer:
    to:
      reviewer: { run: scripts/checks.sh }
  reviewer:
    fresh: true
    to:
      implementer: {}
      done: { run: scripts/open-pr.sh }
---
Implement Linear ticket {{ticket}}. Read it through the Linear tools.

The test writer writes the tests first. The implementer makes them pass. The reviewer reads the
change and sends blockers back.
```

Member options:

| Option | Meaning |
|---|---|
| `agent` | the agent file to use, when it is not the member's name |
| `model`, `effort` | for this member's session. `--set implementer.effort=high` changes it for a run, at `sous run` or `sous resume`, from the member's next turn |
| `harness` | `claude` or `codex`, the program a member with no agent file runs on. `--set implementer.harness=codex` changes it for a run at `sous run`. An agent file names its own program, so `sous check` names a `harness` line on its member as a problem |
| `fresh` | each handoff to this member starts a new session, so a reviewer never reads its own last review |
| `place` | `worktree` gives the member a worktree of its own |
| `to` | the routes: a list of names, or a map from name to route options |
| `helpers` | `false` keeps the member from starting helpers. They are allowed by default |

Route options:

| Option | Meaning |
|---|---|
| `run` | the command that runs when the handoff is called. It gets the message on stdin and the run's inputs in its environment |
| `approval` | on a route to the person: a person must approve, also in a hands-off run |
| `result` | on a route to `done`: a JSON schema the message must fit, for a caller that reads the result with code |

There are no loops, branches, variables, limits or answer formats between members.

### What a command is for

- **A gate**: the tests pass before the reviewer gets the work.
- **An exact action**: commit, push and open the pull request on the way to `done`.
- **A step that holds a secret**: only commands get `secrets.env`.

A command can be any program, so a project that needs exact logic keeps it in a script file of its
own. The page shows a command as one line under the handoff it guards.

## What the agents get

Two tools, on every member:

- `handoff(to, message)`: pass the work on, ask the person, or finish.
- `start(name, prompt, inputs, set, place, why)`: start a helper. Its handoff comes back as a
  message.

The words sous adds to a session shrink to the two tools, the member's routes, and the path of the
notes file. A leading slash command or skill in a message works as typed.

## Setup

A new worktree lacks what git ignores, such as `.env`. Three things cover it:

- `sous run --env-file <path>` is saved with the run. Every turn and command gets it, also after a
  resume.
- `copy:` in a workflow, or in `.sous/config.json` for the project, lists ignored files to copy
  into a new worktree.
- When a project has an agent named `setup`, it runs first in a new worktree. It reads the
  project's own instructions and gets the tests to run. If it cannot, it hands to the person with
  the reason.

## State and resume

A run keeps:

- its record: the workflow as it was at the start, inputs, place, options;
- `messages.jsonl`: every message in order, with its sender, receiver, command result and whether
  the receiver has read it;
- per member: the program's session id, its folder, and whether a turn runs.

Resume reads these and starts the members whose messages wait. A member whose turn was cut goes on
in its own session with `Continue the task.` No turn runs twice from a recording, because no turn
is recorded as a result to replay. A handoff is written to the list before its receiver starts, and
a receiver marks a message read once, so a kill between the two delivers it once.

This removes `sous rerun --reuse`, the `--latest` and `--same` choice, and the frozen-value and
stale-result bugs. `sous rerun` starts the same workflow again from nothing.

A run keeps its workflow text from the start. A route's command runs with the person's environment
and `.sous/secrets.env`, whoever wrote the file. sous asks for no approval, since a member's shell
can run any command.

## What the person sees

### The page

The page is where the owner watches. A run is one thread:

- each handoff as a message: who, to whom, the text;
- a command as one line under it: its name, passed or failed, its time, with the output on a click;
- a member's turn in progress as a live line under its name;
- a click on a member opens its transcript;
- a box sends a message to any member, and answers the one that waits for you;
- a route that waits for approval shows Approve and Send back.

The graph is the team: one box per member and one arrow per route, with the member that holds the
work lit.

### The commands

| Command | Does |
|---|---|
| `sous run` | start a run, in one of the three sizes |
| `sous status [run] [--tree]` | what needs you, what runs, what finished. With a run: its thread, short. With `--tree` and a run: the run and its helpers at every depth, one line each |
| `sous log <run> [-f]` | the thread in full |
| `sous tell <run> [member] <message>` | send a message. It answers a question, sends work back, or steers a running agent |
| `sous approve <run>` | approve a route that waits |
| `sous join <run> <member>` | step into a member's session in this terminal |
| `sous stop <run>` | stop the run. Its folder and sessions stay |
| `sous resume <run>` | go on |
| `sous discard <run>` | delete the run's folder and branches |
| `sous check <workflow>` | read a workflow file and name what is wrong |
| `sous catalog` | the harnesses ready here with their models, and the workflows and agents a run here can use |
| `sous workflows` | the saved workflows |
| `sous serve` | the page |
| `sous doctor` | check the installed programs, and with `--live` run a real turn that runs a shell command and lists the member's tools |

Setup commands stay as they are: `version`, `update`, `skill`, `hook`. `wait` stays for agents that
drive sous. These go: `list`, `show`, `step`, `inbox`, `answer`, `send-back`, `pause`, `rerun
--reuse`, `agents`, `gc`, `prune`, `guide`, `item`. Cleanup of merged worktrees becomes automatic.

Frozen until the base works: `schedule`, `daemon`, `trigger`, `account`. Their code stays and gets
no change. They start a run by a workflow's name, so they can move to the new start later.

## The five workflows on paper

Each fits. What each gives up is listed.

| Workflow | Today | As a team | Gives up |
|---|---|---|---|
| `ticket` | 88 lines | implementer, reviewer, verifier in a chain. `npm test` on the route to the reviewer. Commit on the route to `done` | the cap on review rounds |
| `implement-ticket` | 1,048 lines | the file above. The locked-test rules become `scripts/checks.sh`, or go | the test judge and the per-test steps, unless the project keeps them in its script |
| `emails` | 73 lines | sorter, then writer, then the person with `approval: true`, then `done` | one draft per parallel agent. One writer drafts all, or starts helpers |
| `factory` | 72 lines | a triager that hands to the implementer or to `done` with "too vague". One run per ticket, from a trigger or from a lead that starts helpers | the fetch with an API key in the workflow. A trigger source or an MCP server holds the key |
| `build` | 433 lines | a lead that reads the design, starts one helper team per ticket in the order the tickets need, and lands each | the order as a guarantee. The lead decides it |

## What stays, changes and goes

Three reads of the code, on 2026-12-03, give these sizes.

| Part | Lines | Fate |
|---|---|---|
| `harnesses` package | 6,650 | stays. It knows nothing of scripts. One hard-coded tool name changes |
| `places/` | 510 | stays |
| The MCP endpoint, queue and helper rules in `protocol/` | about 900 | stay. The tool table changes |
| Run lifecycle in `runs/`: launch, worker, records, store, lease, slots, limits, notices | about 5,000 | stay in part. Each calls into the script at its center |
| `workflow.ts`, `workflow-manager.ts` | 4,186 | replaced. About 950 lines exist only for the script and replay, and the rest assumes them |
| `resume*`, `step-ledger`, `checkpoint*`, `call-path*`, `sous-globals` | about 2,100 | go |
| `workflows/`: the script parser, the graph from its text, dry run | about 3,400 | go, but for the folder lookup and the diff |
| `steps/`, `turns/` | 4,360 | replaced. Every part is keyed by the script's call number |
| `room/` | 1,073 | goes |
| Approvals of workflow text | 473 | shrink to commands only |
| `runs/triggers/`, service, cron, accounts | 3,350 | frozen |
| CLI commands and server | 3,930 | change with the command list |
| Page: graph, plan, workflow pages | 4,810 | go |
| Page: run pages | 1,810 | rebuilt as the thread |
| Page: parts, shell, lists, other pages | about 6,000 | stay |

## Rebuild or cut down

**Recommendation: write the middle new, keep the edges.**

The edges are sound and hold no script: the two harnesses, worktrees, the MCP endpoint, the
background worker with its lease and signals, the file store, the page's shell and parts.

The middle is the script engine and everything that names a turn by the script's call number:
the turn runner, deliveries, steering, join, tell, helpers, the inbox, the step views. That number
is in about 15,000 lines. Cutting it out in place means changing each of them while 275 engine test
files, most of which test the old model, stay green or get rewritten one by one.

The new middle is small, because the model is small: a list of messages, a loop that gives a turn
to each member whose messages wait, two tools, and a command runner. It takes these from the old
code as it needs them: the command runner (`code-steps.ts`), the rule after a failed attempt
(`failed-attempt.ts`), the message store, the session hold that `sous join` uses, the usage sums,
and the handling of a usage limit.

It is built beside the old engine, in the same repository, and the old middle is deleted once the
stories below pass on the new one. Until then the old `sous` keeps working.

The risk is that the old middle holds fixes for cases found the hard way: a worker killed between
two writes, a program that dies before it reads its prompt, a Codex stop hook. The stories below
name those cases, and the old tests for them are read before they are deleted.

## Tests

The tests are user stories. Each drives sous as a person or an overseer agent would, through the
`sous` command and the page, and checks what that person would see.

1. A prompt alone runs one session to its handoff to `done`.
2. A team from two names passes work down the chain and ends.
3. A reviewer hands back, the implementer answers, the reviewer finishes.
4. A command on a route fails, the agent gets its output, fixes, and the handoff goes through.
5. An agent hands to the person. The person answers with `sous tell`, and again from the page.
6. A hands-off run answers a question by itself, and the result lists what was assumed.
7. A hands-off run parks on a route with `approval: true`.
8. The worker is killed mid-turn. `sous resume` goes on, and no message is read twice.
9. A run pauses at the usage limit and goes on after it.
10. A person joins a member mid-turn, talks, leaves, and the run goes on.
11. `sous tell` reaches an agent while its turn runs.
12. A member starts two helpers and gets both results.
13. The setup agent meets a missing `.env` and hands to the person with the reason.
14. `sous stop`, then `sous resume`, in the same folder with the same sessions.
15. The page shows the thread, the live turn, and a command's line.
16. A turn that ends without a handoff is continued, not passed on.

Each story runs on scripted stand-in programs on every push, with no credentials. The same stories
run on real models before a release, as the release's gate. The tests of deleted code are deleted
with it. Unit tests stay only where a rule is hard to reach through a story, such as the file
format.

## Build order

1. **The loop.** Messages, turns, `handoff`, commands on routes, `done`, on stand-in programs.
   `sous run` in its three sizes, `status`, `log`, `stop`. Stories 1 to 4 and 16.
2. **The person.** `tell`, `approve`, hands-off, `join`, `resume` after a kill and at the limit.
   Stories 5 to 11 and 14.
3. **Helpers and setup.** `start`, the setup agent, `--env-file`, `copy`. Stories 12 and 13.
4. **The page.** The thread, the team graph, the box. Story 15.
5. **The switch.** `implement-ticket` and the examples as workflow files. One real run on a real
   repository. Then the old middle, its tests, the long guide and the old page parts are deleted,
   and the skill and the help fit on one screen each.
6. **Later.** Schedules, triggers and accounts move to the new start. Tokens per member in the
   thread. A Mermaid export of the team.

## Decided on 2026-12-03

1. **A second engine, built beside the first.** The new code is `packages/engine2`. It depends on
   `harnesses` only, and copies what it needs from the old engine, so the old one is deleted later
   by removing folders. Its command is `sous2` and its home is `~/.sous2`, so both can be installed
   and their runs never mix. At the switch it takes the name `sous`.
2. **Proven stable means four things.** The 16 stories pass on stand-in programs on every push.
   The same stories pass on real models. `implement-ticket` as a workflow file takes one real
   ticket from start to pull request. The owner uses it for a week without the old one. Then the
   old engine, its tests and the long guide are deleted in one pull request.
3. **The old engine gets no fixes.** Its issues go away with it.
4. **The file** is Markdown with frontmatter in `.sous/workflows/`.
5. **One `stop`.** It keeps the folder and the sessions. `discard` deletes them. There is no
   `pause`.

## Decided while building step 1

The design was silent on these, and step 1 took the simplest choice that fits the model.

1. **Reply texts.** An accepted handoff tells the agent to end its turn. A refusal says why and,
   when the target is wrong or missing, lists every name the member can hand to.
2. **The note.** Its parts are joined by a line of `---`. They are the brief when the session has
   not had it, each earlier waiting message with its sender, and the sender of the prompt.
3. **A failed command is a line of the thread.** `messages.jsonl` keeps it as
   `{ failed, from, to, at }`, so status and log show the attempt. No message goes.
4. **The briefed flag.** `members.json` records whether a member's session has had the brief, so a
   later turn in that session does not get it again. A fresh member's new session gets it again.
5. **Workflow or prompt.** `sous2 run X` reads X as a workflow when it ends in `.md` or when a
   workflow file named X exists. Otherwise X is the prompt.
6. **Exit codes of wait and run --wait.** 0 done, 1 failed or interrupted, 2 a wrong call or an
   unknown run, 3 waits for the person, 4 stopped, 5 the timeout passed.
7. **The command's environment.** A route's command runs in the run's folder with the message on
   stdin. It gets `SOUS2_RUN_ID` and each input as `SOUS_INPUT_<NAME>`. Sous keeps the last 200,000
   characters of its output.
8. **The result.** It is the message to done. When the route to done has a command, the
   command's output follows the message.
9. **Codex from `.codex/agents`.** A member whose agent file is in a `.codex/agents` folder runs on
   Codex. Any other member runs on Claude Code.
10. **The stop reason.** A stopped run's reason names the signal the worker got, SIGTERM from
    `sous2 stop` or a signal sent by hand.
11. **No work left.** When no member has a message to work on, nothing went to done and nothing
    waits for the person, the run fails and says so.
12. **The person needs no route.** Every member may hand to the person, listed in `to` or not.
13. **The first message to done ends the run.** Once its sender's turn has ended, the run waits
    for the other running turns, then ends with that message as the result.
14. **The prompt is the last waiting message.** The note holds the earlier waiting messages, so
    none is lost when two arrive before a member works.
15. **A second handoff in a turn is refused.** The reply tells the agent to end its turn.
16. **The receiver starts after the sender's turn ends.** The message is written when the tool is
    called, but its receiver does not start until the sender's turn is over.

## Decided while building step 2

The design was silent on these, and step 2 took the simplest choice that fits the model.

1. **A lock on a run's files.** The worker and the commands both write a run's files. Each change
   takes the file `lock` in the run's folder, which holds the process id. A lock whose process
   died is removed. Item 29 has the rest.
2. **Holds live in `members.json`.** `sous2 join` writes a hold with its process id, and the worker
   looks for holds every 200 ms. A hold whose process died counts as gone.
3. **Join cuts a turn once the program has the prompt**, so the session holds it. The worker then
   closes the program and marks the hold given, and join opens the session.
4. **The joined session has no handoff tool.** Join passes the agent's instructions, model and
   effort, and needs no terminal check. The member hands off in its next turn.
5. **Join refuses a run that is done and a member with no session.** In an interrupted run it ends
   what the worker left first. It exits with the program's exit code.
6. **Leaving a joined session.** Join marks the member's questions to the person answered and sets
   the member to go on, also when it had handed off. It starts a worker only when the run waited
   for the person. A stopped run goes on at `sous2 resume`.
7. **Every `sous tell` is steered into a running turn, whoever sends it.** A tell from a member's
   shell records its sender in `by`, and the receiver sees who sent it. A handoff's message waits
   for the receiver's next turn, as in step 1.
8. **A tell to a done run is refused.** A tell to a stopped, failed or interrupted run is written
   and waits for `sous2 resume`.
9. **Who gets a tell with no member.** The member whose question waits, else a member whose turn
   runs, else the receiver of the last message, else its sender, else the start member.
10. **`sous2 resume` works on failed and waiting runs too.** It refuses a run that is done and one
    whose worker lives.
11. **Every run has a notes file**, since every member's system words name it. When a hands-off
    run refused a question and the file is empty, the result says `(The notes file is empty.)`
    under `Notes:`.
12. **`--set` writes the team member's model, effort or harness.** The form with no member sets a
    run of one member. It checks an effort against the program's list: low, medium, high, xhigh
    and max for Claude Code, and none, minimal, low, medium, high and xhigh for Codex. It checks a
    model against the list the program gives. A name that starts with `claude-` passes, and a list
    sous cannot read skips the check. `sous resume --set` refuses harness.
13. **The wait for a usage limit.** The member goes on 5 seconds after the reset. When the reset
    time has passed it waits 60 seconds, and with no reset time 30 minutes. Status shows the time
    in ISO form.
14. **The status list puts the waiting runs first**, then the rest newest first.
15. **The overseer is a member named `overseer`.** It keeps one session, gets the brief with its
    first question, and may hand to every other member. With no `to`, its answer goes to the
    member that asked last. `--overseer` refuses a team that has a member named `overseer`. The
    overseer may still hand to the person.
16. **A command cut by a stop is no failed command.** No line is written, and the agent's reply
    says the run was stopped. After resume the agent calls handoff again, and the command runs
    again.
17. **`sous2 approve` with nothing to approve exits 1.** When approvals from more than one member
    wait and no member is named, it exits 2 and names the members.
18. **The session id is saved when the program has the prompt**, not when the program names it. A
    kill before that leaves the message unread, and resume sends it again in a new session.
19. **A prompt that drops its note.** When the last waiting message is one the program runs
    without its note, such as Codex's `/compact`, the earlier messages go first in a turn of their
    own.
20. **The worker closes the programs before it writes how the run ended.** When the loop has no
    work, it looks once more under the lock, so a tell that came meanwhile is not lost.
21. **A failed turn sets the member to go on**, so a resume after a failure sends
    `Continue the task.`
22. **`approval` is allowed only on a route to the person.** check names it on any other route.
23. **A usage limit after an accepted handoff ends the member's work.** The handoff stands.
24. **`sous2 stop` on an interrupted run** ends the dead worker's process group, which holds its
    programs, and each route command's group: SIGTERM, then SIGKILL after 3 seconds.
25. **Resume reads the status again under the lock** before it starts a worker. Of two resumes
    at once, one starts the worker and the other says the run runs already. The cleanup of an
    interrupted run ends nothing when the record names another worker by then.
26. **The session id and the read messages are one change.** The worker saves the session and
    marks the messages read under one lock, the session first, so a kill leaves the messages
    unread whenever no saved session holds them.
27. **A run whose handoff to done went through is done for `sous2 tell`**, also while its worker
    closes the programs before it writes how the run ended.
28. **SIGTERM and SIGHUP to `sous2 join`.** While join waits for the session, it lets go of its
    hold. While the program is open, join passes the signal on to the program and then does what
    it does when the person leaves. It exits 143 for SIGTERM and 129 for SIGHUP. When the
    program cannot be set up, join lets go of the hold too.
29. **The lock file is never empty, and a lock 10 seconds old was left behind.** A process writes
    its id, the time and a count to a file of its own and links it to the lock's name. A lock
    whose process died, or that is 10 seconds old, is removed, since a dead process's id can be
    in use again. No change holds the lock that long. A process removes such a lock only while
    it holds the text that showed it was left behind, and lets go of its own lock only while the
    lock holds its own text. A waiter gives up after 20 seconds.

## Decided while building step 3

1. **A worker that cannot start fails the run.** When spawn gives no process, such as in a folder
   that is gone, the run is recorded failed with the reason, and the command that tried exits 1
   with it. Starting a worker clears the run's end time and reason.
2. **Of a stop and a resume at once, the stop wins.** A worker writes its id into the record only
   while the record says running and names no other live worker. Otherwise it exits at once and
   writes nothing. A stop writes stopped only while the record still has the status and worker it
   saw. When a resume started a worker meanwhile, the stop looks again and signals that one. A
   resume that finds the record changed since it looked first refuses and says the run became
   stopped meanwhile.
3. **Agent files are looked up in the project, then in `$CLAUDE_CONFIG_DIR/agents` when that is
   set, then in `~/.claude/agents`.** The home folder still counts when the variable is set.
4. **`sous2 run --wait` takes `--timeout`.** Without `--wait`, `--timeout` stays a workflow
   input, as it was.
5. **A `.sous/.gitignore` keeps the notes out of the agents' commits.** sous2 writes it next to
   the notes file, naming `notes.md` and itself, when the folder has none. No git setting of the
   repository changes. A `.sous/.gitignore` the project has already stays as it is, and then the
   project decides.
6. **The run keeps the path of `--env-file`, not its variables.** Each turn and each route command
   reads the file when it starts, so the variables never land in the run's files, and a fixed
   file counts on resume. A program that a turn keeps open for the member's next turns keeps the
   variables it started with, so a changed file reaches the programs started after the change and
   the route commands. A file that is gone fails the turn that reads it, and the run with it. A
   missing file at `sous2 run` is a wrong call. Node 24 checks an `--env-file` in any place on its
   command line itself, so there it exits 9 with its own message before sous2 starts.
7. **Variables a route's command gets, last one wins:** the person's environment,
   `.sous/secrets.env` in the project, the run's `--env-file`, then `SOUS2_RUN_ID` and the inputs.
   A turn gets the person's environment and the `--env-file`. `sous2 join` gives the program the
   `--env-file` too.
8. **`copy` takes paths from the project's folder, files or folders.** A path outside the project,
   absolute or through `..`, is a problem `sous2 check` names. The workflow's list and the one in
   `.sous/config.json` add up. Only a new worktree gets copies. A missing path is a note from
   sous2 in the thread, `sous: The project has no <path>, so sous2 did not copy it into the
   worktree.`
9. **sous2 adds the member setup only when the project itself has the agent.** That is
   `.claude/agents/setup.md` or `.codex/agents/setup.toml` in the project, not one in the home
   folder, so a person's own agents do not change every project's runs. The run must make a new
   worktree, and the team must have no member named setup. Setup goes first, keeps one session,
   and routes to the start member, which is also where a handoff with no `to` goes, or to the
   person. `--set setup.<key>` works on it as on any member.
10. **Setup never gets the brief, and the brief is a message of its own.** Setup's first message
    is from the person and holds the setup prompt. The brief is a message from the person to the
    start member, flagged brief in the thread. sous2 adds it once, right after the first message
    that reaches the start member, from setup's handoff under the same lock or from `sous2 tell`.
    The start member's turn gets the brief as its exact prompt, and the messages before it go in
    the note, which ends "The message below is the brief of this run, from person."
11. **A member starts only when none of its unread messages comes from a member whose turn still
    runs.** Before, one finished sender was enough. Now the brief, which follows setup's handoff,
    waits with it until setup's turn ends.
12. **A helper's name stands for a saved workflow, then an agent, then a plain session.** The
    workflow is looked up in the starter's project, then in the home. A name that ends in `.md` is
    the path of a workflow file, from the member's folder, and the helper takes the file's `name`
    key, else the file's name without `.md`. Its brief comes first and the prompt after it, and
    `start` gives its inputs in `inputs`. A workflow may go without the prompt. A workflow with
    problems, such as a required input, does not start, and the reply names the problems.
    Otherwise the helper is one member, named after its agent, that hands to `done`, with the
    prompt as its brief, and it takes no inputs.
13. **A helper's name takes letters, digits, dashes and underscores,** and `person` and `done` are
    refused. A workflow file whose name breaks the rule does not start. When a member or another
    helper of the run has the name, the helper gets the name with `-2`, then `-3` and on. The reply
    to `start` gives the name, and the helper's message comes from it.
14. **A helper is a run of its own.** The starter's record lists it under `helpers`, with its id,
    its name and the member that started it, and the helper's record names its `parent`. Its brief
    is a message from the person, and its words say that its handoff to `done` goes to the member
    that started it. It keeps its starter's `--hands-off` and `--env-file`, and gets no overseer. A
    handoff to the person from one of its members goes to the member that started it, unless the
    route needs approval. A helper may start helpers of its own.
15. **A helper works in its starter's folder and shares the notes file there.** Only a workflow
    that says `place: worktree` gives it a new worktree, branched from the HEAD of that folder, so
    the starter's uncommitted work is not in it. A workflow that names no place works in the
    folder, though a run of it from the command line gets a worktree. A helper's new worktree gets
    the project's copies and setup, as any run's does. `place` on `start` wins over the workflow's
    place.
16. **The starter's worker delivers a helper's ending.** A helper that ends done sends its result,
    and one that fails sends `The helper <name> failed: <reason>`, as a message from the helper to
    the member that started it. A helper stopped alone, by `sous stop <helper>` or the page, sends
    `The helper <name> was stopped before it sent a result.`, which the stop writes. A helper
    stopped with its starter sends nothing until it is resumed and ends. sous2 keeps the end time
    of the ending it sent, so each ending arrives once, and a helper that ends again after a resume
    sends its new ending.
17. **A helper is pending until its ending arrives,** also while it waits for the person or its
    starter, is stopped with its starter, or is interrupted. A helper stopped alone is not pending
    once its stop went to its starter. A helper whose run was discarded is not. When a member's
    turn ends with no handoff and no message waits for it, a pending helper makes the member wait
    for the helper's message instead of getting `Continue, or hand off when you are done.` With no
    helper pending, rule 3 holds.
18. **A run with a pending helper stays running,** also while one of its members waits for the
    person, since its worker delivers the helper's ending. `sous wait` on it exits 3 as soon as a
    question waits for the person anywhere in its tree, and otherwise waits until no helper is
    pending. The status list puts a run first when any run of its tree waits for the person.
19. **`start` works only inside the member's turn and before its handoff.** A helper whose worker
    could not start has a failed run, which the reply reports, so its ending is not sent again.
    This holds also when the launch broke off after it made the helper's run and before it started
    the worker. A helper whose run could not be made at all is taken off the list.
20. **A run that ends done or failed stops its helpers,** and theirs, since nobody reads their
    endings any more. Their reason is the one of any stop.
21. **`stop`, `resume` and `discard` of a run go down its helpers.** `stop` stops the run, then its
    helpers, and prints a line for each. `resume` resumes the run with its `--set`, then each
    helper that is stopped or interrupted. A resume of the tree skips a helper stopped alone. Only
    `sous resume <helper>` brings it back. A helper that cannot go on is a line on stderr and exit
    code 1, while the run goes on. `discard` refuses while any run of the tree runs, then deletes
    the helpers, the deepest first, each with its worktree, then the run. A helper's own id works
    with each command and acts on that helper and its own helpers.
22. **`sous2 status` lists only the runs no other run started, each with its helpers under it.** A
    helper's line is indented two spaces for each level, with its name before what it says. A
    helper whose starter was discarded is listed at the top. `sous2 status <run>` lists the run's
    helpers with their status, and a helper's own status names its starter. `--json` stays a flat
    list of every run, each record with its `helpers` and `parent`. `sous status --tree <run>`
    prints the run and its tree, one line each, with each member's harness, model and effort.
23. **A member with `place: worktree` gets the branch `sous2/<run>-<member>`,** in a worktree of
    that name in the home's worktrees folder. sous2 makes it from the HEAD of the run's folder when
    the member's first turn starts, so it has what the members before it committed, and not their
    uncommitted work. The member keeps it for the whole run, also when `fresh` gives it a new
    session. Its turns, its routes' commands, `sous2 join` and the helpers it starts work there.
    Outside a repository the member works in the run's folder. In the worktree's name, a
    character of the member's name other than a letter, digit, dash or underscore becomes a dash.
24. **A member in its own worktree still shares the run's notes file,** in the run's folder. Its
    worktree gets the run's copies, taken from the run's folder, and has no setup turn. The record
    keeps the copy list for this. sous2 merges nothing between the branches, and the members decide
    what goes from one to the other. `sous2 status <run>` names the member's folder and branch, and
    `sous2 discard` deletes the worktree and the branch with the run's.
25. **A stop reads a run's helpers only once that run no longer runs.** `sous2 stop` and the end
    of a run stop each helper, then read that helper's own helpers and stop them the same way. A
    run that does not run starts no helper, and `start` refuses then, as outside a turn. So when a
    helper the stop has not reached yet starts a helper of its own, the stop finds that one too.

## Decided while building step 4

1. **Each transcript line carries its member's turn.** The loop counts `turn` in `members.json`
   when a turn starts and writes that number on each line of the turn. The lines already had
   their time from the program. `turns` still counts the turns that ended. A line written before
   this has no turn, and the transcript page shows it under "Before turns were counted".
2. **The live line shows only the running turn.** It is the member's latest tool call or text of
   that turn. A turn with nothing to show yet says "starts its turn", not what the last turn did.
3. **A member's question to the person counts whatever the run's status.** A run whose helper runs
   stays running while a member waits for the person. A member's question is its last message to
   the person that nobody answered. A run that is done asks nothing.
4. **`sous2 status` agrees with the page.** A tree in which a run waits, or a member waits for the
   person, comes first, and its line says the question. `sous2 status <run>` prints one line per
   member that waits, such as `agent waits for you: ...` or `writer waits for your approval:
   ...`. `--json` gives the question on the run and on each member that asks.
5. **The page reads its own address again each second, while its tab shows.** Its script swaps
   each part whose HTML changed. Each read of a page reads the run files again, so the server needs
   no watcher, no JSON endpoint and no change signal of its own. A change shows within a second.
6. **A refresh keeps the reader's place.** Details the person opened stay open. The element at the
   top of the window stays where it was, and a page read to its end stays at its end. The box is
   outside the parts a refresh swaps, so it never touches what the person types.
7. **The buttons and the box run the commands' own code in the server's process.** The box and
   Send back run what `sous2 tell` runs, and Approve, Stop and Resume run `sous2 approve`, `stop`
   and `resume`. The page shows what the command printed under the box. The HTTP status is 200
   for exit code 0, 400 for a wrong call, and 409 for the rest.
8. **Answer and Send back point the box at the member that asks.** They send nothing themselves,
   since the person has to say what to change. The box sent to nobody in particular goes where
   `sous2 tell` without a member sends it.
9. **The server listens on 127.0.0.1, at port 4318 or the next free one of the 19 after it.**
   `--port N` takes N or fails, and `--port 0` takes any free port. It answers only when the Host
   names 127.0.0.1 or localhost with its port. A post must send JSON of at most 1 MB, and an
   Origin, when the browser sends one, must be the page's own. So another site cannot post to it.
   A path with a `%` that starts no escape gets 400. A path that starts with `//` is a path, not
   a host.
10. **Text from agents never runs as HTML.** The page escapes it, then reads Markdown: paragraphs,
    headings, lists, quotes, code, bold, italics and links to http and https only. A single line
    break stays a line break, as agents write it.
11. **A command that failed shows under the next handoff on the same route.** Until one goes
    through, it is a line of its own in the thread. Each command line says passed or failed, how
    long it took and the command, and a click shows its output.
12. **The lit boxes of the graph are the members whose turn runs, and the person while a member
    waits for it.** With neither, the members whose work goes on next are lit. Nothing is lit in a
    run that is done. A member that asks the person without a route to the person gets a dashed
    arrow to the person's box while its question waits.
13. **The home page groups a run with its helpers.** A tree is under "Needs you" when any run of
    it needs the person, under "Running" when its top run runs, and under "Finished" otherwise,
    stopped and interrupted runs too. A helper's row is under its starter's row.
14. **Stop shows on a run that runs or waits, and asks to confirm.** Resume shows on a run that is
    stopped, failed or interrupted. A run that is done has neither, and no box.
15. **A member's transcript shows each tool's input and output cut to 4000 characters,** on a click.
    The files keep them whole.
16. **The one-line texts drop the Markdown marks.** A run's row, its question and its live line
    show the words without stars, backticks or link addresses.
17. **A member's turn count counts the turn that runs.**
18. **`sous2 help` stays at 24 lines.** A step 1 test holds it there, so the line for `serve`
    took the place of a blank line.
19. **Each line and turn of a transcript page has an id from its place.** The ids are `line-<n>`,
    the line's place in the member's transcript from 0, and `turn-<n>`, or `turn-before` for the
    lines before turns were counted. The file only grows, so a refresh finds the same line by its
    id. It reopens a line the person opened and keeps the line they read in place.
20. **The element a refresh keeps in place holds the top of the window.** It is the innermost
    element with an id whose box holds the window's top edge, or else the first one whose top is
    inside the window. It is never an element below the window. Lines added above such an element
    move it, and the reader would move with it. Before, the page took the first element whose top
    was below the window's top edge, which on a transcript was the live line at its end, so each
    new line pushed the reader down.
21. **A route's command runs only once its process is on record.** The worker starts bash with a
    gate that waits for the line `go` on fd 3. It records the process group in `members.json`
    under the run's lock, then writes the line, and the gate execs bash on the command, which
    keeps the pid and the group. A worker killed before it writes the line closes fd 3, and the
    gate exits with 130 without running the command. So `sous2 stop` finds each command that ran.
    Before, the command ran from the spawn, and a worker killed while it waited for the lock left
    a command that no stop could find.
22. **A member counts as running from the change that counts its turn.** `running` and `turn`
    change together, so the page never shows a member at work with its last turn's lines. Before,
    a member that took the work back showed its old turn's last line until the new turn was
    counted. A member whose work returns before a turn, since the person holds it or it waits for
    its helpers, no longer counts as running for that moment. The same change takes the member's
    `goOn` and its wait for helpers. A worker killed before that change leaves them in place, and
    one killed after it leaves the member marked running, which the next worker turns into `goOn`.
    Either way the member goes on with `Continue the task.` Before, `goOn` went in a change of its
    own ahead of the turn's, and a worker killed between the two lost the cut turn, so the run
    failed since no member had work. A test kills the worker after each of its saves of
    `members.json` from the resume to the counted turn.

## Decided while writing the workflow files

1. **A route's command is a script in the example's `scripts/` folder.** It is executable and
   says at its top what it checks or does. The project commits it, since a new worktree has only
   the committed files, and git keeps the executable bit.
2. **A test command stays an input, `--test`, with `npm test` as its default.** The scripts read
   it from `SOUS_INPUT_TEST`, so a project with other tests changes the input, not the script.
3. **The ticket workflow commits on the route from the verifier to `done`.** The command runs the
   tests once more, then commits every change with the ticket's first line as the title, at most
   72 characters, as the old workflow did. A ticket that changed no file commits nothing.
4. **The verifier hands a failed case back to the implementer.** The chain of the table has one
   route back, from the reviewer. The old workflow ended with a failed verdict instead, which a
   team cannot do without a handoff to `done`.
5. **The reviewer of the ticket workflow is fresh,** as the old workflow started a new reviewer
   each round.
6. **The textkit examples keep their agents in `.rulesync/subagents`.** sous2 reads
   `.claude/agents`, so `examples/README.md` says to run `rulesync generate` in the copy first. A
   name with no agent file runs as a plain session, so the workflows also run without it.
7. **The emails workflow works in the project folder,** with `place: folder`, since it changes no
   code. The old workflow had no place at all. `drafts.md` lands in the project folder, as before.
8. **Only the brief keeps the mail writer from handing to `done` before the person approves.** The
   route to the person has `approval: true`, but a route to `done` cannot ask whether the person
   approved.
9. **The approved message goes to `drafts.md` whole:** the drafts, then the emails that need no
   reply. The old workflow kept that list out of the file and returned it apart.
10. **The factory is one run per ticket.** sous2 has no triggers yet, so a shell loop over
    `tickets/` or over Linear keys starts the runs, one `sous2 run factory --ticket` each. The
    input takes the ticket's text or a Linear key, which the members read through their Linear
    tools. With a key, the commit's title is the key.
11. **The build is a planner and a lead, and each ticket is a helper run of `build-ticket`.** That
    workflow says `place: worktree`, so each ticket gets a worktree branched from the run's
    branch. The lead lands each ticket with `scripts/land.sh`, through its own shell tool. The
    lead's instructions are an agent file, `build-lead`, in the example's `.claude/agents`, since
    the old workflow kept them in its code.
12. **The stage's test command comes from `STAGE_TEST` in the run's `--env-file`.** A helper gets
    only its workflow's default inputs, but it keeps its starter's env file. The lead checks the
    variable before the first ticket and asks the person when it is not set.
13. **A ticket's commit title is the first line of the reviewer's message to `done`,** the
    ticket's id and title, since a helper workflow gets nothing from its starter but the prompt.
14. **A stuck implementer hands to `done` a message that starts with "Stuck:",** and the lead
    parks the ticket and skips the tickets that need it. No fresh implementer takes a ticket in
    the same folder, since each helper run has a folder of its own.
15. **The reviewer of `build-ticket` is not fresh,** as each ticket of the old workflow had one
    reviewer for all its rounds.
16. **The verifiers are agent helpers in the run's folder,** so the proofs land there.
    `scripts/commit-proofs.sh` commits the proofs folder before a fix ticket starts, so its
    worktree has their scripts, and again on the route to `done`.
17. **implement-ticket locks the tests in a commit.** `scripts/lock-tests.sh` runs on the test
    writer's route to the implementer. The first time, it commits every change. The ref
    `refs/worktree/sous2/tests/<run>` names that commit, so a lock counts only in its own run and
    goes away with the worktree. A later handoff from the test writer adds to the same commit the
    locked files as they are now and the files it staged. The implementer does not commit, so the
    tests' commit stays the branch's last. `scripts/checks.sh` compares the locked files with it.
18. **The reviewer and the verifier may hand to the test writer,** for a case that no test
    catches, as the old flow sent a missing test to the test writer. The sketch in "The workflow
    file" had no such route and no verifier.
19. **The person stands in for the test judge.** An implementer that finds a locked test wrong
    hands to the person with the evidence. The person tells the test writer to change the test,
    and its next handoff locks the change.
20. **`scripts/open-pr.sh` takes the pull request from the message to `done`:** the first line is
    the title, the rest the body. It commits the rest of the work with the title, so the pull
    request has two commits, the tests and the work. The branch is the title in lower case with
    dashes, as the old workflow made it from the key and the title.
21. **The `base` input is only the pull request's target.** A run starts from the folder's
    checked-out commit, so the person checks out the base branch first. Empty means the default
    branch that `gh repo view` names.
22. **The `qa` input's three modes live in the brief.** The reviewer reads the mode and hands to
    the verifier or to `done`. The verifier keeps its proofs under `~/.local/state/sous-proofs`,
    outside the repository, as the old default did.
23. **The owner's agents say to report through a report tool.** The brief tells each member to
    hand off instead, with the report as the message, and to read the ticket through its own
    Linear tools.
24. **An agent file's `mcpServers` adds `mcp__<server>` to its `tools` list.** Claude Code gives a
    subagent the tools of each server its `mcpServers` names, even when `tools` names only
    built-in tools, and rulesync writes the owner's reviewer that way. Without the entry, the
    step's allow list refused every `mcp__linear__*` call. An entry is a server's name or an
    inline server keyed by its name. sous2 starts no inline server, so only a server the person
    has set up answers. An agent with no `tools` list keeps every tool, as before.

## Decided while writing the live stories

1. **The live stories live in `packages/engine2/test/live/`.** `stories.test.ts` names the 16
   stories in order, and `person.ts`, `resume.ts` and `team.ts` hold most of their bodies, with
   `world.ts` and `page.ts` as helpers. Stage 7 of the new page added story 17, the page's live
   story, to `stories.test.ts`, and the stories now read the page's JSON with `test/helpers/api.ts`
   in place of `page.ts`. Only `stories.test.ts` ends in `.test.ts`, so the package's test command
   finds it, and it skips with a reason unless `SOUS2_LIVE=1` is set.
2. **Each named member has an agent file in the project's `.claude/agents` with `model: haiku`
   and `effort: low`.** The person's own agents folder may hold an agent of the same name, such
   as `implementer` or `reviewer`, and the project's file comes first. A prompt run's `agent`
   gets the model and the effort with `--set`.
3. **The model check reads the record, the members file and claude's session files.** Each
   member's options or agent must say haiku and low, each session id in `members.json` must name
   a session file with answers, and every answer in every session file claude kept for the
   world's folders, subagents too, must come from a haiku model. claude offers each session an
   advisor tool whose definition names a model of its own, claude-opus-5-5 on this account, so no
   answer in those files may call a tool of that name.
4. **The stories keep the caller's HOME and CLAUDE_CONFIG_DIR,** so claude uses the person's
   login and keeps its sessions in the person's projects folder, as a session opened by hand does.
   The world's temporary folder stays after the story, and the test's output names it.
5. **A long task is a committed script, `wait.sh`.** The Bash tool of Claude Code refuses a plain
   `sleep` in the foreground. Stories 8, 10, 11, 14 and 15 use the script to keep a turn running
   long enough to kill, stop, join, tell or watch it.
6. **Story 9 runs live on a faked limit.** An account cannot reach its usage limit on demand, so
   a proxy fakes one, as item 11 says. Its fake twin in `test/resume.test.ts` proves it too.
7. **Story 5 sends its second answer with the page's own POST to `/runs/<id>/tell`,** the call
   the box makes, as the fake twin does. It reads the run's row in `/api/home`, and story 15 reads
   `/api/runs/<id>`, both as JSON. Story 17 opens the run's page in Chromium. A workflow's member
   asks the person, the person answers in the box, and the member's next turn gets the answer.
8. **Story 10 answers the trust question once and leaves with `/exit`.** The member's worktree is
   new to claude, so the interactive session asks first, as in the harnesses' live join test.
   The question can show before it takes keys, so the person moves to Yes and confirms from what
   the screen shows, two seconds apart.
9. **A message sent mid-turn is found in claude's session as an attachment.** Claude Code keeps
   it as a `queued_command` attachment, not as a user message, so story 11 reads it there.
10. **Story 12's code words are in the reader's agent file, never in the member's brief.** The
    member learns them only from its helpers' messages, and the story checks that each message,
    as sous2 wrote it, is in the member's session. A helper's message is never steered mid-turn,
    so it is there as a turn's prompt after the note that names its sender, or in an earlier
    message's note. The brief says that each message is the code word alone. Without that line,
    Haiku called a bare word an empty message and handed to the person.
11. **Story 9 is the one live story whose event a proxy fakes.** An account cannot reach its
    usage limit on demand. So the member's claude, on the person's login, talks to the API through
    `limit-proxy.ts`, a proxy on 127.0.0.1 that the run's `--env-file` names as
    `ANTHROPIC_BASE_URL`. The proxy forwards each request unchanged and streams each answer back.
    The first `POST /v1/messages` that holds the story's code word starts the limit, with a reset
    15 seconds later. Until the reset, the proxy answers each `POST /v1/messages` itself with the
    429 the API sends at a usage limit. That answer is a `rate_limit_error` with the
    `anthropic-ratelimit-unified-*` headers set to rejected and to the reset. Claude Code turns
    those headers into its rejected `rate_limit_event`, with the reset as `resetsAt`, and ends the
    turn. The harness's `usage_limit`, the run's wait, what `sous2 status` shows and the turn after
    the reset in the same session then run as they would at a limit the API set.

    The proxy rejects every `POST /v1/messages` until the reset, not only the first. Under the
    Agent SDK, claude sends a second request with a session's first prompt, for the session's
    title, next to the turn's own request. Both hold the code word. A proxy that rejected one
    request alone rejected the title's, let the turn's through, and the turn ended done with no
    wait. Through the proxy, the title's request asked for Haiku at medium effort. Sessions that
    talk to the API directly get a title too, so they send that request as well. In story 9 the
    limit rejects it.

    Claude treats a base URL that is not Anthropic's as a third-party endpoint. Through the proxy,
    its requests carry fewer tools than a direct session's and no advisor tool. When this was
    written they carried 14 tools and 2 system blocks, where story 8's carried 16 and 3.

    The proxy keeps two values of each `POST /v1/messages` body, its model and its
    `output_config.effort`. Story 9 checks that every request the proxy forwarded asked for Haiku
    at low effort, and that every request named Haiku. The requests carry the person's login, so
    the proxy keeps no header and no other part of a body. Its lines name only the method, the
    path, the status and the ratelimit headers of the answers it made. `test/limit-proxy.test.ts`
    runs the proxy in the default tests against a local fake API, with a made-up token, including
    an answer the API cuts short.

## Decided at the switch

The owner switched on 2026-12-04, before the real `implement-ticket` run and the week of use that
choice 2 of 2026-12-03 names. The design was silent on these, and the switch took them.

1. **The switch built nothing new.** The new engine became `sous` as it was at step 4, with the
   names changed, one refusal added (item 6) and the code the old engine alone used deleted.
2. **`packages/engine2` became `packages/cli`.** The package is `@sous-run/cli` at 0.1.0, and its
   bin `sous` is `dist/cli.js`. The commands moved from `cli.ts` to `main.ts`, and `cli.ts` is
   the entry, which was `bin.ts`. The package publishes `dist`, `page`, `skill`, its own
   `README.md`, `LICENSE` and `NOTICE`. `scripts/pack.mjs` copies only `LICENSE` and `NOTICE` in
   before a pack and removes them after.
3. **Every `sous2` name became `sous`.** The command, the home `~/.sous`, `SOUS_HOME`, the live
   tests' `SOUS_LIVE` and `SOUS_LIVE_CLAUDE`, the test refs `refs/worktree/sous/tests/<run>`, and
   each text that names the command. The runs `sous2` made in `~/.sous2` stay there, and `sous`
   does not read them.
4. **`sous` shares `~/.sous` with sous 0.1.0, and moves and deletes none of its files.** It reads
   only `claudePath` and `codexPath` from `config.json`, its own runs, which are the folders of
   `runs/` that hold a `run.json`, and the `.md` workflows. An old run's id, such as
   `mwr2y79g-vaba0h`, never matches a new one, such as `20261204-123728-bcdf`, so an old id and
   the old `runs/projects/` folder are no run. Each command says there is no such run and exits 2,
   and the page gives 404. An old worktree in `worktrees/` and its branch `sous/<old id>` stay
   until the person deletes them. The changelog tells the person, with 0.1.0 and before they
   upgrade, to finish old runs, to run `sous daemon stop` and then `sous daemon uninstall`, and to
   stop each `sous serve`. It also says how to stop an old service or `sous serve` that still runs
   after the upgrade, by the `pid` field of `~/.sous/daemon.pid`, and how to remove a service file
   left installed, since launchd or systemd would start `sous daemon run` every 10 seconds.
5. **One test runs the built `sous` in a home that 0.1.0 left.** `old-home.test.ts` fills a temp
   home with made-up copies of the old files, runs `dist/cli.js` through every command and the
   page, and checks that every old file and folder is as it was. `world(t, rules, { built: true })`
   runs the built file. `pnpm test` builds it first, and the other tests still run the source.
6. **A name that stands for a JavaScript workflow of 0.1.0 is refused.** When `sous run` or
   `sous check` finds no `.md` workflow for a name, it looks where 0.1.0 looked. A file
   `<name>.workflow.js`, `<name>.workflow.mjs`, `<name>.js` or `<name>.mjs` in the same two
   folders is an old workflow. So is the path of a `.js` or `.mjs` file with a line that starts
   `export const meta`, which 0.1.0 required as a workflow's first statement. Either makes the
   command exit 2 with a message that names the file. A folder, or another `.js` file such as
   `app.js`, is no old workflow, and `sous run` takes its name for a one-word prompt, as it did
   for every such name before the refusal.
7. **What the commands table lists and the switch did not build stays out.** `sous workflows`,
   `doctor`, `update`, `skill` and `hook`, the `result` route option, and the automatic cleanup of
   merged worktrees. `schedule`, `daemon`, `trigger` and `account`, which this design froze, went
   with the old engine, since their code started old runs. Step 6 of the build order moves
   schedules, triggers and accounts to the new start. `sous --version` went too, and
   `sous version` stays. Later the skill's live trials turned this around. Agents called
   `sous --version` and `sous check --help` and got exit 2, so `sous --version` came back, and
   `--help` or `-h` after any command prints the help.
8. **The exit codes of `sous wait` are the new ones.** 0 done, 1 failed, 2 a wrong call or an
   unknown run, 3 waits for the person, 4 stopped, 5 timeout. The changelog names this as a
   breaking change, since 0.1.0 used 2 for paused, 3 for stopped and 4 for a question.
9. **`@sous-run/engine` is not published again.** It stays on npm at 0.1.0. A release publishes
   `@sous-run/cli` and `@sous-run/harnesses`.
10. **`harnesses` stays as it was.** Its entry still exports 12 names that only the old engine
    imported, and only its tests import `matches` from `tools.ts`. The architecture test records
    both in its table of known breaks, rather than the switch pruning the package.
11. **The golden files went with the old command.** They pinned what the old `sous` printed. The
    architecture test now covers two packages, `cli` and `harnesses`, and its rule for the Inside
    table reads `packages/cli/README.md`.
12. **The skill stays at `packages/cli/skill/sous/SKILL.md`, and no command installs it.** The
    package ships it, and the README says to link the folder into `~/.claude/skills/sous`. It and
    `sous help` each fit on one screen. Later the owner turned this around. A link into npm's global
    folder breaks when a Node version manager switches versions, so `sous skill install` came back,
    and it copies the folder.
13. **The new runs keep `worktrees/<run>` and `sous/<run>`, though a 0.1.0 service that still
    runs would delete them.** Each hour that service removes the clean worktrees in
    `~/.sous/worktrees` whose branch is merged into the project's branch, in each project a 0.1.0
    run used. A new run's worktree has no commit of its own at first, so it is one of them. Another
    folder for the new worktrees would keep them clear of that cleanup. But the old service would
    still start schedules, triggers and resumes on the old code, so only stopping it makes the
    upgrade safe, and the changelog's upgrade steps stop it. The names stay as this design, the
    READMEs and the tests give them.

## Still open

- **The colleague's requests.** Kept here: a real `doctor --live`, a schema on the final result,
  and later a Mermaid export. A retry of a finished step becomes `sous tell <run> <member>`.
  Dropped: a read contract for the event log.
