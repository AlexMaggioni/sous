# Schedules and the `sous:` line: design

This describes sous before the step model. `docs/features/steps/DESIGN.md` describes sous now.

This file makes `PLAN.md` exact. `PLAN.md` holds the owner's decisions, the stages and the gates.
This file holds the behavior, the file formats, the messages and the code each stage changes. Each
choice made here has a number in the decision log at the end, and `PLAN.md` lists the numbers.

The code facts below were checked on `schedules` at 288cf20a. The cli's sources are in
`packages/cli/src`.

## The `sous:` line

### The key

A workflow's frontmatter takes `sous` at the top and on any member.

```yaml
sous: false              # no member may call sous, other than help and version
team:
  triager:
    sous: [run, status]  # this member may call these two
    to: [done]
  writer:
    to: [done]           # no line of its own, so the top line holds and it may call none
```

| Value | Meaning |
| --- | --- |
| no key | any command |
| `false` | none |
| `[]` | none, the same as `false` (decision 23) |
| `[run, status]` | only these |

`sous: true`, a string, a number, a key with no value, or a list with a non-string in it is a
problem that `sous check` names: "sous: takes false or a list of sous commands." On a member it
reads "sous: in member triager takes false or a list of sous commands."

The words are the command names that `main.ts` dispatches, other than the internal `_worker`:
`run`, `wait`, `status`, `log`, `tell`, `approve`, `join`, `stop`, `resume`, `discard`, `check`,
`serve`, `schedule`, `service`, `help` and `version` (decision 14). A word covers the command with
any subcommand and any argument, so `schedule` allows `sous schedule on`. A word that is not one
of these is a problem: "sous: in member triager names discrd, which is not a sous command. The
commands are run, wait, ... help and version." On the top line it reads "sous: names discrd,
...". `help` and `version` may be listed, and always work anyway. `schedule` and `service` are
words from stage 1 on, before their commands exist, so a line written early stays valid.

The list of words lives in `workflow.ts`, beside the check that uses it. `store.ts` imports
`workflow.ts`, and `limits.ts` imports `store.ts`, so a list in `limits.ts` would make an import
cycle.

`sous check` names the problem, and `sous run` of a workflow with a bad line exits 1 with the
problem, as for any other problem of the file.

`workflow.ts` reads the key into the team:

- `Team` gets `sous?: false | string[]`, from the top line.
- `Member` gets `sous?: false | string[]`, from the member's line.
- `TOP_KEYS` and `MEMBER_KEYS` get `sous`. `readMember` reads it beside `helpers`.

The line a member has is `member.sous ?? team.sous` (decision 15). A member's line wins over the
top line. A member that sous adds, the setup member or the overseer, has no line of its own, so the
top line holds for it.

A run from a prompt or from `--team a,b` has a team with no line, so its members may call any
command. A run from the page's Start is one of these or a workflow, the same as on the command
line.

### The marker

A member's process gets two variables, `SOUS_RUN_ID` (the run's id) and `SOUS_MEMBER` (the
member's name). Codex drops a variable whose name holds KEY, SECRET or TOKEN from a shell's
environment by default. These two names hold none of those words.

Where they are set:

- **A turn.** `loop.ts` builds `step.env` from `runEnv(record)` and sets it only when the file of
  `--env-file` gives a variable. It becomes `{ ...runEnv(record), SOUS_RUN_ID: run.id, SOUS_MEMBER:
  name }`, set on every turn. Claude's program gets `step.env` through `claudeEnv` in
  `packages/harnesses/src/claude/program.ts`, and Codex's app server gets it through `codexEnv`, one
  server per member session. A member's shell and its tools inherit them from there.
- **A joined session.** `joinRun` in `main.ts` runs the program with `{ ...runEnv(record),
  ...program.env }`. It gets the two variables too, since the program is the member's session. The
  person's own shell is never changed. Only the program that `runByHand` starts has them.

The architecture test lets only `home.ts` and `command.ts` of the cli read `process.env`. So
`home.ts` gets three small functions, and the other files call them (decision 29):

- `memberMark()` gives `{ member, run }` from `SOUS_MEMBER` and `SOUS_RUN_ID`, or undefined when
  `SOUS_MEMBER` is unset or empty.
- `personEnv()` gives a copy of `process.env` without both variables.
- `forgetMemberMark()` deletes both from `process.env`.

Where they are removed:

- **A worker.** `startWorker` in `runs.ts` spawns with no `env` option today, so the worker gets
  its caller's environment. It passes `env: personEnv()`. Without that, a run that a scout starts
  with `sous run` would start its worker, `sous _worker <id>`, with the scout's marker. When the
  scout has a line, that line refuses `_worker`, so the new run would never start. Its turns and
  route commands would be safe either way, since the loop sets each turn's marker anew and
  `runCommand` drops `SOUS_MEMBER`.
- **A route command.** `command.ts` line 42 builds `{ ...process.env, ...options.env, SOUS_RUN_ID:
  options.runId }`. It removes `SOUS_MEMBER` from that environment. The worker has none already, so
  this guards against a later change. A run's tests cannot tell it apart from the worker's
  removal, so a unit test calls `runCommand` in a process that has `SOUS_MEMBER` set.
  Route commands keep `SOUS_RUN_ID`, as today, and stay unlimited.
- **`sous serve`.** It calls `forgetMemberMark()` when it starts (decision 22). The terminals it
  opens for Join and the browser it opens then never get them. A run its round starts gets a
  worker with `personEnv()` either way, but `launchRun` first runs `git worktree add` with serve's
  own environment, and the project's git hooks run there. Stage 1 builds the call. Stage 3 makes
  its test strong: a project whose `post-checkout` hook writes `SOUS_MEMBER` to a file, a schedule
  that fires in a `sous serve` started with the marker, and the file reads "unset". `sous _round`
  calls `forgetMemberMark()` at its start too, for the same git and hooks.
- **The service file.** It keeps a short list of variables (decision 11), and these two are not in
  it.
- **The tests.** `test/with-temp-home.mjs` removes `SOUS_RUN_ID` already. It removes `SOUS_MEMBER`
  too, so a test started from a member's shell runs as the person would. The `DROPPED` list in
  `packages/cli/test/helpers/world.ts`, which each sous a test world starts goes without, gets
  `SOUS_MEMBER` beside `SOUS_RUN_ID`. The live world in `test/live/world.ts` drops both as well.

The tests see `personEnv()` through what a worker passes on. A route command of a run started
under the marker records its environment, and it has no `SOUS_MEMBER`. The worker itself is
started by `sous run`, so the test of the removal starts that `sous run` with the marker set.

A turn now always has `SOUS_RUN_ID`. Before, a member's shell had it only when a route command
ran. The implement-ticket example's `lock-tests.sh` and `checks.sh` used `${SOUS_RUN_ID:?}` to
stop a person who ran them by hand, and a member's shell would now pass that guard. Each script
also refuses when `SOUS_MEMBER` is set, with "Only a handoff runs this script.", since a route
command never has it.

### The check

`main()` in `main.ts` runs one check before it calls `command()`. `pageAction` calls `command()`
directly for the page's buttons, so the page is never checked. The page acts for the person.

The check is `limit(name, mark, home)` in a new pure file, `limits.ts`. `main()` calls it with
`memberMark()` and the name it dispatches, which is `help` when `sous` has no argument.
`memberMark()` gives an empty or missing `SOUS_RUN_ID` as an empty run id, which no run has, so
`limit` refuses it with exit 2 and a message of its own.

```
limit(name, mark, home):
  if mark is undefined, return. The caller is the person.
  if name is help, --help, -h, version or --version, return.
  record = the record of run mark.run in home
  if there is no such run, or record.team.members has no mark.member,
    throw Usage(the unknown-member message)
  line = member.sous ?? record.team.sous
  if line is undefined, return.
  if line is a list and holds name, return.
  try to add a note to the run's thread, and ignore a failure
  throw Usage(the refusal message)
```

The forms that always pass are `sous` with no argument, `sous help`, `sous --help`, `sous -h`,
`sous version` and `sous --version`, the forms `main.ts` dispatches to the help and the version.
The check reads only the first argument, so `sous run --help` is a call of `run`. Once a call
passes, `--help` or `-h` after its command prints the help and runs nothing.

The note is best effort. A note that cannot be written, such as when the run's lock stays taken
past the 20 seconds that `locked` in `store.ts` waits, is dropped, and the refusal still exits 2
with its message.

`Usage` and `Problem` are private classes of `main.ts` today, and `guarded` turns a `Usage` into
exit 2 and any other error into exit 1. They move into a new pure file, `errors.ts`, which
`main.ts`, `limits.ts`, `schedules.ts` and `service.ts` import (decision 33). `guarded` stays in
`main.ts` and works as before.

- The limits come from the run's record, which holds the team as it was when the run started.
  The workflow file sits where the member works, so the check never reads it.
- A helper run has a record of its own, and its members get its id as `SOUS_RUN_ID`.
- A name that is not a command, and `_worker`, are refused for a member with a line, like any word
  the line leaves out. A member with no line gets the usual "Unknown command" for a wrong name.
- The home is `homePaths()`, from `SOUS_HOME` or `~/.sous`. A member's process inherits
  `SOUS_HOME` from the worker, which inherits it from whoever started the run. `main` makes a
  relative `SOUS_HOME` absolute first (decision 56), since a worker starts in the run's folder.
- The refusal is a `Usage`, so `guarded` prints it after "sous: " and exits 2.

The messages, exactly:

- A list: "The member triager may call sous run and sous status. sous discard is not one of
  them." Three or more join with commas and "and". The words keep the line's order, once each.
  `help` and `version` are left out of "may call", since they always pass, and a line that lists
  only them reads as `false`.
- `false` or `[]`: "The member triager may not call sous, other than sous help and sous version.
  sous discard is refused."
- Unknown run or member: "SOUS_MEMBER names the member triager of run r-1, and sous cannot find
  it. To call sous as yourself, unset SOUS_MEMBER and SOUS_RUN_ID." Nothing goes into a thread.
- An empty run id: "SOUS_MEMBER names the member triager, and SOUS_RUN_ID is empty. To call sous
  as yourself, unset SOUS_MEMBER and SOUS_RUN_ID."

`appendNote` adds a note to the thread (decision 4) that reads "The member triager called sous
discard, which its sous: line does not allow. It may call sous run and sous status." For `false`, it
ends "It may call no sous command." instead. `sous log` and the page show it as sous's own line,
as they show other notes.

### What the line is not

The line keeps a member to its job. It is not a security boundary (decision 16). A member that
removes `SOUS_MEMBER` from its environment calls sous as the person, and sous does not try to stop
that. sous never removes a member's shell, tools or MCP servers. The line covers the `sous`
command only. The `start` tool, which starts helpers, has its own key, `helpers: false`.

A Codex member works in Codex's workspace-write sandbox, where its shell may write only the
workspace and the temporary folder, with no network. A `sous` command that writes the home, such
as `sous run` or the refusal's note, goes outside it. Codex then asks its own reviewer, and sous
accepts what reaches it, as `docs/reference.md` says under "What members may do". This design
does not widen the sandbox. The live Codex story keeps its home under the temporary folder, so it
does not prove a write to `~/.sous`. `owner-check.md` names this for the owner to try by hand.

### A helper's line

`startHelper` in `helpers.ts` takes the helper's team from `shapeOf`. When that team has no top
line (`team.sous` is undefined), it sets `team.sous` to the starter member's line, `member.sous ??
team.sous` in the starter's record (decision 15). Then:

- A helper from a prompt, or from a workflow with no line at all, takes the starter's line.
- A helper from a workflow with a top line keeps its own top line.
- A member of the helper's workflow with its own line keeps it.
- A starter with no line gives none, so the helper's members may call any command.

A run that a limited member starts with `sous run` from its shell is not a helper. Its worker
starts without the marker, so its members have the lines of their own workflow, and its route
commands run unlimited.

## A schedule

### The `on:` block

```yaml
on:
  schedule: "0 * * * *"        # required. Cron, five fields, the machine's local time
  inputs: { label: bug }       # optional. The run's inputs
  hands_off: true              # optional. As sous run --hands-off
  overseer: lead               # optional. As sous run --overseer lead
place: folder
team:
  triager:
    sous: [run, status]
    to: [done]
---
Find the Todo tickets with the label {{label}}. ...
```

- `TOP_KEYS` gets `on`. The `yaml` package follows YAML 1.2, which reads `on` as the string "on",
  not as true. A test parses a file with an `on:` block and asserts the key reads as "on", so a
  change of YAML library or schema fails the build.
- The keys under `on` are `schedule`, `inputs`, `hands_off` and `overseer` (decision 7). Another
  key is a problem: "on: has the key when, which is not one of schedule, inputs, hands_off and
  overseer."
- `schedule` is a string. `inputs` is a map whose values are strings, numbers or booleans, each
  turned into its string, as a flag's value would be. `hands_off` is true or false. `overseer` is
  a non-empty string, an agent's name.
- `Workflow` gets `on?: OnBlock`, with `OnBlock` as `{ schedule: string; inputs: Record<string,
  string>; handsOff: boolean; overseer?: string }`. `handsOff` is false when the block leaves
  `hands_off` out, and `inputs` is `{}` when it leaves `inputs` out.
- `parseWorkflow` also returns the block as `on`, beside `inputs`, whenever the frontmatter is a
  map and the block has the right shape, even when the file has other problems. So the hold can
  compare the block of a file that has a problem elsewhere.
- `parseWorkflow` returns `frontmatter: false` when the file has no frontmatter, or its
  frontmatter is not YAML, or is not a map. Its first problem then says which.
- `parseWorkflow` checks the block with the rest of the file. So `sous check`, `sous run`, `sous
  schedule on` and a fired run all name its problems, and a file whose block has a problem does
  not run by hand either, as for any other problem of the file.
- `loadWorkflow` in `runs.ts` passes `on` and `frontmatter` through, so the round and the list read
  a file the way `sous run` does.

The messages for a block of the wrong shape:

- `on:` that is not a map: "on: takes a map with a schedule key."
- No `schedule`, or one that is not a string: "on.schedule is missing. It takes a cron line, such
  as \"0 * * * *\"."
- `inputs` that is not a map, or a value that is a list or a map: "on.inputs takes a map of names
  to strings, numbers, or true and false."
- `hands_off` that is not a boolean: "on.hands_off must be true or false."
- `overseer` that is not a non-empty string: "on.overseer takes an agent's name."
- `sous:` at the top with the wrong shape: "sous: takes false or a list of sous commands." On a
  member: "sous: in member triager takes false or a list of sous commands."

Only the shape problems of the `on:` block leave `on` out of what `parseWorkflow` returns. A bad
`sous:` line is a problem elsewhere in the file, so it keeps `on`, and so does an unknown key under
`on`. A block of the right shape with a bad cron line, a bad input or an overseer clash still gives
`on`, so the hold compares it.

An input value turns into its string with `String(value)`, as YAML read it, so `1.50` gives "1.5"
and `true` gives "true". A null value, such as `label:` with nothing after it, is a problem of the
wrong shape. A cron line needs quotes in YAML, since `* * * * *` unquoted is a YAML alias and the
frontmatter then is not YAML. The examples and the docs quote it.

`sous check` names these problems in the `on:` block:

- A bad cron line, with the field and the reason: "on.schedule: the hour field has 24, and hours
  go from 0 to 23."
- A cron line that matches no minute in the next five years, such as `0 0 30 2 *`: "on.schedule
  matches no time in the next five years."
- An unknown key under `on`.
- An input that the workflow does not declare, and a required input with no default that
  `on.inputs` leaves out. `parseWorkflow` binds `on.inputs` with `bindInputs` and puts "on.inputs:
  " before each problem that gives, so `sous check` and a fired run name the same problems.
- `overseer` on a team that has a member named overseer, as `sous run --overseer` refuses it: "on:
  has overseer, and the team has a member named overseer, so it cannot add one."

The cron messages, after "on.schedule: ":

- A count of fields other than five: "the line has 4 fields. A cron line has five: minute, hour,
  day of month, month and day of week."
- A value out of its field's range: "the hour field has 24, and hours go from 0 to 23." The other
  fields read "minutes go from 0 to 59", "days of the month go from 1 to 31", "months go from 1 to
  12" and "days of the week go from 0 to 7".
- A name or any other word: "the day of week field has mon, and the fields take numbers." An
  `@hourly` line reads "the line has @hourly, and the fields take numbers."
- A range that runs backward: "the hour field has the range 5-1, which runs backward."
- A step of 0: "the minute field has the step 0, and a step is 1 or more."
- A step after a single number, such as `5/15`: "the minute field has 5/15, and a step goes after *
  or a range."
- An empty part, such as `1,,2`: "the minute field has an empty part."

`sous check` with no `--input` flag binds nothing itself for a file with an `on:` block of the
right shape, since `parseWorkflow` binds `on.inputs` already. A block of the wrong shape fails the
check with its own problem, and the check binds as today beside it. So a scout whose required
input `on.inputs` gives passes `sous check`. With `--input` flags, or for a file with no block, it
binds them as today.

`parseWorkflow` reads the clock for the five-year test, as `next(cron, new Date())`.

### The cron reader

A small reader in `packages/cli/src/cron.ts`, with no library (decision 1).

- Five fields: minute (0-59), hour (0-23), day of month (1-31), month (1-12), day of week (0-7,
  where 0 and 7 are Sunday).
- Each field is a list of parts split on commas. A part is `*`, a number, a range `a-b`, `*/s`, or
  `a-b/s`. Names (`mon`, `jan`) and the `@hourly` forms are problems, and the message says the
  fields take numbers.
- When both day fields are restricted, a day matches when either matches. When one is `*`, only
  the other counts. This is how the cron of most systems reads them. A day field is restricted
  unless it is exactly `*`, so `*/1` counts as restricted.
- The fields match the local time of the machine, through `Date`'s local getters.
- `parseCron(text)` gives `{ cron }` or `{ problem }`. `latest(cron, after, upTo)` gives the last
  matching minute in `(after, upTo]`, or none. `next(cron, from)` gives the first matching minute
  after `from` within five years, or none. Both walk whole minutes and jump over a day or an hour
  that cannot match, so a search over a year stays quick. `said(cron)` gives the line in words for
  the page, or undefined.
- `cron.ts` exports only these four, and each lands with its first importer in `src`, because the
  architecture test fails on an export that only tests import. Stage 2 exports `parseCron` and
  `next`, for the check and the list. Stage 3 adds `latest` for the round, and stage 6 adds `said`
  for the page. A helper that only tests would import stays private.

For daylight saving time (decision 20), the reader walks real minutes and reads each in local
time. In the hour that the clock skips, a minute in it never comes, so it never fires. In the hour
that the clock repeats, a minute in it comes twice and can fire twice. The skip rule still holds,
so the second fire skips while the first run goes.

`said(cron)` puts these forms into words, with times as 24-hour `HH:MM`, and gives undefined for
any other form, which the page then shows as written:

| Line | Words |
| --- | --- |
| `* * * * *` | every minute |
| `*/n * * * *`, n under 60 that divides 60 | every n minutes |
| `m * * * *` | every hour at minute m |
| `m h * * *` | every day at HH:MM |
| `m h * * 1-5` | every weekday at HH:MM |
| `m h * * d`, one day from 0 to 7 | every Monday at HH:MM, with the day's English name |
| `m h d * *`, one day of month | on day d of each month at HH:MM |

### The state file

One file, `<home>/schedule-state.json`, with one entry per project and workflow (decision 3). It
is written through `writeJson` (a temporary file, then a rename) and changed only under a file
lock on `<home>/schedules.lock`, the same kind of lock that a run's record uses. sous 0.1.0 kept
its schedules as a list in `<home>/schedules.json`. This sous never reads, writes, moves or
deletes that file (decision 70).

`store.ts` gets `lockFile(path, label, change)`, the lock that `locked` takes today, on any lock
path. The label names what the lock guards in the message of a lock that stays taken: "The lock of
<label> stayed taken for 20 seconds, last by process 4242: <path>". `locked(run, change)` keeps its
form and calls ``lockFile(run.lock, `run ${run.id}`, change)``, so its message stays the same and
`startWorker`, `resumeOne` and the other callers do not change. The schedules' label is "the
schedules". `store.ts` also gets `readState(path)` and `writeState(path, value)`, which read and
write a JSON file of the home through `writeJson`. `lockFile` and `writeState` make the parent
folder when it is missing, so a fresh `SOUS_HOME` works.

`schedules.ts` is pure. It reads and writes files only through `store.ts`, `runs.ts` and
`place.ts`, and imports `node:crypto` for the hash and `node:path`, which the architecture test
lets a pure file import.

```json
{
  "schedules": [
    {
      "project": "/Users/me/code/app",
      "workflow": "triager",
      "on": true,
      "hash": "9c1f0e...",
      "since": "2026-12-06T14:59:30.000Z",
      "handled": "2026-12-06T15:00:00.000Z",
      "lastRun": "20261206-150000-ab12",
      "skips": [
        { "at": "2026-12-06T16:00:12.000Z", "minute": "2026-12-06T16:00:00.000Z", "reason": "Its last run 20261206-150000-ab12 is running." }
      ]
    }
  ]
}
```

- `project` is an absolute path. `workflow` is the workflow's name, which `findWorkflow` looks up
  in the project, then in the home's workflows. `sous schedule on` and `off` take a name only, not
  a path (decision 36), so the round finds the same file whatever its own folder is.
- `on` is true while the schedule is on. `sous schedule off` sets it false and keeps the rest.
- `hash` is the SHA-256, in hex, of the `on` that `parseWorkflow` gives, written as JSON with
  the keys sorted at every level (decision 2). Since that value has `handsOff` false and `inputs`
  `{}` when the block leaves them out, and each input as a string, `hands_off: false` and no
  `hands_off` give the same hash, as do `count: 3` and `count: "3"`. A change of a comment or of
  spacing in the block keeps the hash. A change of a value changes it.
- `since` is when the person last turned it on. `handled` is the start of the last cron minute the
  round handled, by firing, by skipping, or by passing it while held. Both are ISO times in UTC.
- `lastRun` is the id of the last run this schedule started. Runs that run started never count.
- `skips` holds the last 20 skips, oldest first (decision 9).

A file that is missing reads as no entries. A file that does not parse is a problem that `sous
schedule` and the page report, and the round leaves it as it is and starts nothing. A write keeps
any other top-level key the file has, so a later version's keys survive this one's writes.

### Turning it on and off

`sous schedule on <workflow>` and `sous schedule off <workflow>` act on the project of the current
folder. The project is the folder itself, as for `sous run`, where `projectDir` is the folder
where the command ran (decision 21).

`sous schedule on` does this:

1. A name with a `/` or that ends in `.md` exits 2 with "sous schedule on takes a workflow's name,
   such as triager, not a path." It finds the file with `findWorkflow(name, cwd,
   home.workflows)`. When there is none, it exits 2 with "No workflow triager in <cwd> or in
   <home>/workflows."
2. It parses the file. When the file has problems, it prints them as `sous check` does and exits
   1. These are the file's own problems, the ones a fired run reports, and not the problems of
   the agent files it names. Under `--json` they go to stderr, so stdout holds nothing. When the
   file has no `on:` block, it exits 1 with "triager has no on: block, so it has no schedule."
3. Under the lock, it writes the entry with `on: true`, the new `hash`, `since` now, and
   `handled` the start of the current minute. A minute that started before the turn-on never
   fires. When the entry is on already with the same hash, it changes nothing.
4. It prints "The schedule of triager is on in <cwd>. It runs next at <time>." and, when nothing
   is awake, the awake notice below.

`sous schedule off` sets `on: false` under the lock and prints "The schedule of triager is off in
<cwd>." With no entry, or with an entry that is off already, it prints the same line and exits 0.

`sous schedule` lists every entry of the state file, then each workflow of the current project
and of the home's workflows that has an `on:` block and no entry for the current project, as off.
For each it prints the workflow, the project as `~/...`, the cron line, the state, the next time,
the last run with its status, and the last skip or the hold's reason. Under the list it prints the
awake notice when an entry is on and nothing is awake.

The entry's `workflow` is the name the person typed, which is the file's name without `.md`. The
list finds the current project's and the home's workflows with `workflowNames(projectDir,
homeWorkflows)`, a new function in `workflow.ts` beside `findWorkflow`, which gives the names of
the `.md` files of both folders.

The list prints one line per entry, with times in local time as `YYYY-MM-DD HH:MM`:

```
triager in ~/code/app, 0 * * * *: on, next at 2026-12-06 16:00. Its last run 20261206-150000-ab12 is running.
scout in ~/code/app, */15 * * * *: on, next at 2026-12-06 16:15. Its last run 20261206-153000-cd34 is done. Skipped 2026-12-06 16:00: The run could not start: on.inputs: The input label is required. Give it as --label <value>.
digest in ~/code/app, 0 9 * * *: held. The on: block of digest changed since it was turned on. Run sous schedule on digest in ~/code/app to accept it.
audit in ~/code/app, 30 2 * * 1: off.
```

- The cron line and its comma are left out when the file is gone or its block cannot be read. A
  held entry whose block changed and can be read shows the new cron line.
- Paths show as `~/...` when they are under the person's home folder, in the hold's reasons too.
- "next at" shows only for `on`. It is `next(cron, now)`.
- The last run reads "Its last run <id> is <status>." with the status that `shownStatus` gives,
  or "Its last run <id> is gone." when its record is gone. A record that does not parse reads "Its
  last run <id> cannot be read.", and the list still exits 0. It is left out when there is none.
- The last skip comes after the last run, as "Skipped <minute>: <reason>". A held entry shows the
  hold's reason instead.
- With no entry and no workflow with a block, it prints "No schedules."
- The time in "It runs next at <time>." of `sous schedule on` takes the same form.

Under `--json`, `lastRun.status` is `gone` when the run's record is gone, `unreadable` when it
does not parse, and `lastRun` is absent when there is none. The awake notice is never printed
under `--json`, since `awake` says it.

`sous schedule` with another word than `on` or `off` exits 2 with "sous schedule takes on
<workflow>, off <workflow>, or nothing." A `schedule-state.json` that does not parse, or whose
shape is wrong, makes `sous schedule`, `on` and `off` exit 1 with "<home>/schedule-state.json
cannot be read: <reason>." They leave it as it is.

The help line is `sous schedule [on|off <workflow>] [--json]`. The help stays within the 24 lines
and 100 columns that `commands.test.ts` asks, so the two `sous run "<prompt>"` lines become one,
`sous run [--team a,b] "<prompt>"`, to make room.

`--json` on each prints one object. For the list:

```json
{
  "awake": { "at": "2026-12-06T15:00:30.000Z", "url": "http://127.0.0.1:4318" },
  "schedules": [
    {
      "project": "/Users/me/code/app",
      "workflow": "triager",
      "file": "/Users/me/code/app/.sous/workflows/triager.md",
      "cron": "0 * * * *",
      "state": "on",
      "next": "2026-12-06T16:00:00.000Z",
      "lastRun": { "id": "20261206-150000-ab12", "status": "running" },
      "lastSkip": { "at": "...", "minute": "...", "reason": "..." }
    }
  ]
}
```

`awake` is null when nothing is awake. `state` is `on`, `off` or `held`. A held entry has `held`,
the reason. `next` shows only for `on`. `file` and `cron` are absent when the file is gone or its
block cannot be read. `on` and `off` print the one entry in the same shape, without `awake`.

### The hold

The round and the list work out the hold each time from the file, with nothing stored for it. An
entry that is on is held when:

- Its project folder is gone. The reason reads "The project folder <project> is gone."
- `findWorkflow` finds no file. The reason reads "No workflow triager in <project> or in
  <home>/workflows."
- `parseWorkflow` gives `frontmatter: false`, so the block cannot be read. The reason reads "The
  frontmatter of triager cannot be read, so neither can its schedule. <the first problem>"
- `parseWorkflow` gives no `on`, since the file has no block now or the block has the wrong shape,
  or the block's hash differs from the entry's. The reason reads "The on: block of triager changed
  since it was turned on. Run sous schedule on triager in <project> to accept it."

The round and the list read the file with `loadWorkflow` and test the folder with `isFolder` from
`place.ts`, both of which exist today.

While an entry is held, the round sets `handled` to the start of the current minute and starts
nothing, so a minute that passed while held never fires later (decision 17). This needs no cron
line, which a held entry may not have. Once the file is back as it was, or the person turns the
schedule on again, it fires at its next minute. A hold is not a skip, so it does not fill `skips`.
The list and the page show it as the state.

A problem elsewhere in the file, with the `on:` block unchanged, is not a hold. The round records
it as a skip at each minute the schedule matches.

### The round

`round(home, now, deps)` in `packages/cli/src/schedules.ts` does one round and returns the ids of
the runs it started. It takes the time as an argument, so tests drive it with a fake clock.
`deps.start` starts a run the way `sous run` does (below) and returns its id, and `deps.resume`
resumes one (stage 4, so it is optional until then). `main.ts` passes both in, as it passes
`pageAction` to `serve` today, so `schedules.ts` does not import `main.ts`.

```ts
type Fire = { project: string; workflow: string; on: OnBlock; minute: string };
type RoundDeps = { start(fire: Fire): string; resume?(id: string): Promise<void> };
```

`latest(cron, after, upTo)` in `cron.ts` gives the last matching minute after `after` and at or
before `upTo`, or nothing. It walks real minutes in local time and skips days and hours that
cannot match, as `next` does.

For each entry that is on:

1. Work out the hold. When the entry is held, set `handled` under the lock to the start of the
   minute of `now`, and go to the next entry.
2. `minute = latest(cron, handled, now)`. When there is none, go to the next entry. When several
   minutes passed, `latest` gives the last one, so the schedule fires once (the missed round).
3. Under the lock, read the entry again. When it is off now, or its hash is not the one the hold
   test saw, a `sous schedule off` or `on` came in between, so go to the next entry. When its
   `handled` is at `minute` or later, another process handled it, so go to the next entry.
   Otherwise set `handled` to `minute`.
4. Still under the lock, read the record of `lastRun`. When `shownStatus` gives `running`,
   `waiting` or `interrupted`, push a skip, "Its last run <id> is running." ("is waiting for you",
   "is interrupted"), write the entry and go to the next entry. `done`, `failed` and `stopped`
   do not skip, and neither does a run that is gone. Gate 7 says "runs or waits". Its script
   counts `interrupted` as running, as `PLAN.md`'s skip rule does. The owner's triager is
   hands-off, so it never waits. The proof of the wait uses a second schedule with no
   `hands_off`, and an interrupted run, which needs a killed worker, is proved in a test of
   `round` itself.
5. Write the entry and let go of the lock.
6. Start the run with `deps.start`. On success, under the lock, set `lastRun` to its id. When it
   throws, such as for a workflow with problems now, push a skip whose reason reads "The run could
   not start: <message>", and leave `lastRun` as it was.
7. Wait for the event loop's next turn (`setImmediate`) before the next entry, so the beat's timer
   can run between two starts.

An entry whose work throws, such as for a `lastRun` record that does not parse, gets a skip with
the message as its reason, and the round goes on to the next entry. One bad record never stops the
other schedules. When the round had found the cron minute, the skip takes it and `handled` moves to
it, so the next round does not try that minute again. Otherwise the skip takes the start of the
minute of `now`, and a skip with the same minute and reason as the last one is not added twice.
A `schedule-state.json` that does not parse stops the whole round, as it stops `sous schedule`
(stage 2), and `sous serve` prints the round's failure each 30 seconds until it is fixed.

The lock covers the mark and the skip test, not the start (decision 19). `launchRun` makes a
worktree and can take longer than the lock's ten seconds. The mark comes first, so a second
process that runs the same round finds the minute handled and starts nothing. A process that dies
between the mark and the start loses that minute's run, and the next minute fires as usual.

`lastRun` is set after the start, so the skip test of a second process can miss a run that is
still starting. That needs two processes that run rounds, such as two `sous serve`, and a start
that takes longer than the gap to the schedule's next minute. The two runs then overlap once.
sous accepts that (decision 42). One `sous serve` never overlaps its own rounds.

A fired run is `sous run <workflow>` in the project, with `on.inputs` as its inputs, `--hands-off`
when `hands_off` is true, and `--overseer` when `overseer` is set. `deps.start` calls `startRun` in
`main.ts` with those, and with the project as its folder, so a fired run and a typed one take the
same path (decision 27).

- `startRun` falls back to a prompt run when no workflow file has the name. So `deps.start` first
  finds the file with `findWorkflow(name, project, home.workflows)`, and throws a `Problem` when
  it is gone, the way `startFromPage` does. The file can go between the hold test and the start.
- `deps.start` builds the parsed command by hand, with `on.inputs` as its inputs and the two
  flags. It never turns an input into a flag, since an input named `team` would read as `--team`.
- A fired run reports the file's own problems, `fileProblems`, and not the problems of binding
  the inputs again, which would name a missing input twice. The skip's reason is one line, with
  the problems joined by a space and no file path.
- `startRun` takes one more argument, the schedule's mark, and passes it to `launchRun`. `Launch`
  and `launchRun` take one more field, `schedule`, and write it to the record:

```ts
// RunRecord
/** The schedule that started the run: its project, its workflow and the cron minute it fired for. */
schedule?: { project: string; workflow: string; minute: string };
```

`sous status <run>` prints "Started by the schedule of triager at 2026-12-06 15:00." under its
first line when the record has it, with the minute in local time. `statusText` lives in `show.ts`,
so the time's format, `local()`, moves from `schedules.ts` into `show.ts`, which `schedules.ts`
imports already. The other way round would be an import cycle.

### A round on a given clock

Tests and proof scripts start the real round in a process of its own, the same as `_worker`, with
an internal command: `sous _round --at <ISO time>` (decision 32). It runs one round with that time
as `now` and the real `deps` that `main.ts` builds, and prints each fired run's id. It is not one
of the words of `sous:`, so a limited member cannot call it. The help does not list it.

- A test turns a schedule on, then runs `sous _round --at` with a time after the cron's next
  minute. It needs no `sous serve` and no wait for a real minute.
- Two `sous _round --at` with the same time, started at once, prove gate 9. The project's
  `post-checkout` hook sleeps two seconds, so the first is still starting its run when the second
  reads the entry. That is the case the mark-first order exists for.
- `_round` with no `--at`, or with a time it cannot read, exits 2 with its usage line. It reads a
  date, a time to the minute or finer, and a zone, such as `2026-12-06T06:00Z` or
  `2026-12-06T15:00+09:00`. A date alone, a time with no zone, or a day its month lacks is a wrong
  call, because `Date` would read `1` as the year 2001 and `02-31` as a day in March.
- `_round` takes the time only from its argument. It never reads a clock variable, so no setting
  of the person's shell can move the clock of a real round.

### The timer and the awake file

`sous serve` runs a round when it starts and then 30 seconds after the last round ends (decision
6). A round that throws prints "sous: the round failed: <message>" on stderr and the next round
runs as usual. A round runs to its end before the next one starts. In `sous serve`, a schedule
fires within 30 seconds of its minute. On the fake clock of `_round`, it fires at the minute.

`serve(home, options, perform, io)` takes the round as `options.round(now)` and the gap as
`options.every`, which is 30000 milliseconds unless a test gives less. Both timers start after
the server listens, since the beat holds the URL. `stop()` clears both timers, waits for a round
that is under way, and removes `serve.json`.

It writes `<home>/serve.json` when it starts and then each 30 seconds, on a timer of its own
beside the round's (decisions 18 and 31). Starting a run blocks the process, since `launchRun`
runs git and waits on locks, so the beat waits for at most one run's start. The round yields
between entries, so a round that starts several runs never holds the beat longer than that. A
`post-checkout` hook that runs longer than 90 seconds still makes the home read as asleep.

```json
{ "pid": 4242, "url": "http://127.0.0.1:4318", "beat": "2026-12-06T15:00:30.000Z" }
```

A write that fails prints "sous: serve.json could not be written: <message>" once, and `sous
serve` goes on serving. It prints the line again only after a write works and a later one fails.

The URL has no slash at its end. The home is awake when `beat` is less than 90 seconds old. When
`sous serve` stops, it removes the file when the file still holds its own pid. A file that a
killed process left goes stale in 90 seconds. With two `sous serve` on one home, each writes its
own beat over the other's, and the home reads as awake while either runs. When the one that wrote
last stops, it removes the file, and the home reads as asleep until the other's next beat, at most
30 seconds later.

Every `sous serve` now writes `serve.json` and runs rounds, the browser stories' too. With no
`schedule-state.json` a round does nothing.

The awake notice reads "Nothing fires schedules now. Run sous serve, or sous service install to
start it at each login." `sous schedule` and `sous schedule on` print it when an entry is on and
the home is not awake.

A second `sous serve` on the same home serves as it does today (decision 12). With no `--port`, it
takes the next free port after 4318. Its rounds run beside the first one's, and the lock keeps them
to one run per schedule and minute. So a person can open `sous serve` in a project while the
service runs, and that page lists the project first, since the page's first project is the folder
where its `sous serve` started.

## Recovery (stage 4)

This part is the owner's to confirm, so it lives in its own file, `packages/cli/src/recovery.ts`,
with its own state file, `<home>/recovery.json`. Taking it out means deleting that file, its call
in the round, the `resume` line in `scheduleDeps` in `main.ts`, its row in the package README, its
tests and its gate. `RoundDeps.resume` can go with them.

The round resumes a run that some earlier round saw running and that it now finds interrupted
(decision 5). `recovery.json` keeps the runs it saw, so the list lasts across a restart of
`sous serve` and a restart of the machine. A run that the person stopped never resumes by itself,
since `sous stop` makes it stopped, not interrupted. The worker takes SIGTERM as a stop too, so a
run cut off by a clean shutdown, which sends SIGTERM first, ends stopped and stays so. A worker
killed by SIGKILL or SIGHUP, or by a crash or a power cut, leaves the run interrupted, and the
round resumes it.

```json
{
  "seen": ["20261206-150000-ab12"],
  "resumes": { "20261206-150000-ab12": { "count": 1, "last": "2026-12-06T15:01:00.000Z" } }
}
```

Two kinds of run never resume by themselves, and `owner-check.md` names both:

- A run that was already interrupted before the first round on this home that wrote
  `recovery.json`.
- A run started outside a round, by `sous run` or the page, whose worker dies within 30 seconds of
  its start, before any round saw it running. A run that a schedule fires is seen in the round
  that fired it, since recovery runs after the schedules.

Recovery acts only on a run whose record says `running` with a pid that is gone. A run that waits
for the person has no worker, a record left `running` with no pid stays `running`, and a worker
that ends `failed` is done with its turn. None of them resumes. Gate 10 kills a worker in its turn.

At each round, after the schedules, recovery works in two steps. It runs even when the schedules
part threw, and the round then throws the schedules' error.

1. Under `lockFile` on `<home>/recovery.lock`, with the label "recovery", it decides.
   - For each id in `seen` whose record `shownStatus` gives `interrupted`, when `count` is under 3
     and `last` is a minute or more before the round's `now`, or absent, it adds 1 to `count`,
     sets `last` to `now`, and puts the id on the list to resume. A `last` after `now`, after the
     clock went back, waits until the clock passes it by a minute.
   - When `count` is 3, it adds the note "sous resumed this run 3 times after its worker stopped,
     and stops trying. Run sous resume <id> to try again." The run stays interrupted, and a
     schedule whose last run it is keeps skipping, so the person sees it.
   - `seen` becomes every run, top run or helper, whose `shownStatus` gives `running` now, plus
     each interrupted run that still has resumes left, plus each id on this round's list. The id
     that takes its third resume stays in `seen`, so a later round sees it die and adds the note.
     A run that got the note leaves `seen`, so the note comes once.
   - `resumes` drops each run that is not running and not interrupted. A run whose folder is gone
     leaves `seen` and `resumes`.
   - It writes `recovery.json` only when it changed, so a round with nothing to do writes nothing.
2. With the lock let go, for each id on the list, it reads the record again and passes over the
   id unless `shownStatus` still gives `interrupted`, so a `sous stop` since step 1 wins. Then it
   adds the note "The run's worker stopped, so sous resumed the run (<count> of 3).", with the
   count after step 1 added to it, and calls `deps.resume(id)`. A resume that throws adds the note
   "sous could not resume the run: <message>". Each id has its own catch, so a run removed since
   step 1 is passed over and the others still resume.

The resume runs outside the lock because it starts a worker and may take seconds. Two rounds at
once cannot resume one run twice, since the first one's `last` makes the second one wait a minute.

A `recovery.json` that does not parse throws the Problem "<home>/recovery.json cannot be read:
<message>.", as a bad `schedule-state.json` does. A run record that does not parse makes `listRuns`
throw, as it makes `sous list` fail, and the round throws with it. The runs it fired are already
recorded, so only the ids `sous _round` prints are lost. `sous _round` prints the runs it fired,
never the runs it resumed. The notes in each run's thread show those.

`resumeOne` stays in `main.ts`, since it uses `Problem` and `applySettings`. `main.ts` passes it
to the round as `deps.resume`, with no settings, the same way it passes `startRun` as
`deps.start`. A helper is a run with its own record, so each interrupted helper resumes on its
own, the same as its starter. `sous resume` by hand keeps working as today and leaves `count` as
it is. So a run resumed by hand after the bound is running and back in `seen`. If its worker dies
again, it gets the note again and no resume, as the note's "Run sous resume <id> to try again"
says.

## The service (stage 5)

`sous service install`, `sous service uninstall` and `sous service status`, each with `--json`, in
`packages/cli/src/service.ts`. They work on macOS (launchd) and Linux (a systemd user unit).
Elsewhere they exit 1 with "sous service works on macOS and Linux."

The launchd label is `run.sous.serve` (decision 10), in
`~/Library/LaunchAgents/run.sous.serve.plist`. The systemd unit is `sous-serve.service`, in
`${XDG_CONFIG_HOME:-~/.config}/systemd/user/`. 0.1.0 used `run.sous.daemon` and `sous.service`.

`installService` takes the program as an argument, `program: string[]`. `main.ts` builds it as
`[process.execPath, ...process.execArgv, realpath(process.argv[1]), "serve", "--no-open"]`.
`startWorker` passes `process.argv[1]` as it is. The service needs the real path, since a global
install reaches the cli through a link in npm's `bin` folder, and a `pnpm` or `npm` upgrade can
change where that link points. After an upgrade, the person runs `sous service install` again, and
`CHANGELOG.md` says so.

The working folder is the person's home folder (decision 34). So the page that the service serves
lists the home folder as its first project, and the person's projects come after it in the
project list, as they do today for any `sous serve` started in a folder that is not a project.
`owner-check.md` names this.

A run that the service fires uses the logins in the folders that Claude Code and Codex use. The
service never holds a token. A person who logs in to Claude Code only with `CLAUDE_CODE_OAUTH_TOKEN` in their
shell, and has no login in the folder, gets fired runs that fail at their first turn, with the
login error in the run's thread (decision 37). `owner-check.md` names this.

The file's environment (decision 11) sets `PATH` to the `PATH` of the shell that ran `sous
service install`, and copies `SOUS_HOME`, `XDG_CONFIG_HOME` and the variables that point Claude
Code and Codex at their login folders, when that shell has them. launchd starts a program with a
short PATH, and the copy lets the service find `git`, `claude`, `codex` and whatever a scout
calls, such as `gh`. No token, key or other variable goes into the file. `sous service status`
prints the PATH the file holds. After a change of PATH, the person runs `sous service install`
again.

The architecture test keeps the names of the login-folder variables (`CLAUDE_CONFIG_DIR`,
`CODEX_HOME`) inside the two adapters of `packages/harnesses`. So the harnesses' entry exports
`folderVariables()`, which gives those names from each adapter, and `service.ts` asks `home.ts`
for the values with `keptEnv(names)` (decision 30). The Claude token is not a folder variable and
never goes into the file.

The macOS file:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>run.sous.serve</string>
  <key>ProgramArguments</key>
  <array><string>/path/to/node</string><string>/path/to/cli.js</string><string>serve</string><string>--no-open</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>...</string></dict>
  <key>WorkingDirectory</key><string>/Users/me</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/Users/me/.sous/serve.log</string>
  <key>StandardErrorPath</key><string>/Users/me/.sous/serve.log</string>
</dict>
</plist>
```

`service.ts` XML-escapes each string. It loads the file with `launchctl bootstrap gui/<uid>
<file>` and unloads it with `launchctl bootout gui/<uid>/run.sous.serve`. It ignores a failed
unload, since the job may not be loaded.

The Linux file:

```ini
[Unit]
Description=sous serve, which fires sous schedules

[Service]
ExecStart="/path/to/node" "/path/to/cli.js" "serve" "--no-open"
Environment="PATH=..."
WorkingDirectory=%h
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
```

`service.ts` quotes each word and escapes `\`, `"` and `%` as `\\`, `\"` and `%%`. It loads the unit
with `systemctl --user daemon-reload`, then `systemctl --user enable --now sous-serve.service`.
It unloads it with `systemctl --user disable --now sous-serve.service` and ignores a failure. The
log goes to the journal.

`sous service install` does this:

1. When a 0.1.0 file is there (`run.sous.daemon.plist`, or `sous.service` in the same folder),
   it exits 1 and changes nothing (decision 13). It prints "A sous 0.1.0 service is still
   installed at <path>. Remove it first:" and the two commands that `CHANGELOG.md` gives for the
   platform.
2. When its own file is there, it unloads it.
3. It writes the file, then loads it.
4. It prints "The sous service runs sous serve at each login, and runs now. Its file is <path>."

`sous service uninstall` unloads the service, then removes the file. With no file, it prints "No
sous service is installed." and exits 0.

`sous service status` reads the file and `serve.json`, and asks the system whether the job runs
(decision 26). On macOS it runs `launchctl print gui/<uid>/run.sous.serve` and reads the line
`state = running`. On Linux it runs `systemctl --user is-active sous-serve.service` and reads
`active`. A command that fails or is missing reads as not running. It prints:

- whether the file is there, and its path
- the PATH the file holds
- whether the job runs
- whether the home is awake, and at which url
- a line for a 0.1.0 file that is still there

The tests:

- `installService`, `uninstallService` and `serviceStatus` take the platform, the label, the
  program, the environment and the paths as arguments. Tests call them for both platforms, with
  `PATH` set to a folder of stand-in `launchctl` and `systemctl` scripts that log their arguments
  and print a set answer for `print` and `is-active`.
- No test loads a real service, and every path is under the test's temporary home.

The by-hand check of gate 11 is a script in `docs/proof/schedules/`. The verifier runs it once on
this Mac, as gate 11 says, and the owner may run it again (decision 61).

1. It makes a temporary `SOUS_HOME` whose `config.json` points `claudePath` and `codexPath` at the
   fake programs, and a temporary project with a workflow on `* * * * *` and a fake rule that hands
   off to done.
2. It turns the schedule on in that project.
3. It calls `installService` with the label `run.sous.serve.check`, that `SOUS_HOME` in the
   environment, and the program `main.ts` would build.
4. It waits up to 150 seconds for a run whose record has `schedule`, and prints its id.
5. It calls `uninstallService` and removes the temporary folders, whether the wait passed or not.

So the check proves that launchd starts the service at load, with the PATH and folders from the
file, and that the service fires a schedule. It never touches the person's own home or their
`run.sous.serve` job.

The check passes its own `env` to `installService`, with `FAKE_RULES` and `FAKE_LOG` beside the
kept variables, so the fakes under launchd read the rule. Its user home is a temporary folder, so
the plist sits in a temporary `Library/LaunchAgents`. A fired run's worker is detached and outlives
`bootout`, so the check's trap runs `sous stop` on each run before it removes the folders.

### Settled before the build

The stage 5 planner's questions, answered:

- `serviceSetup(home, program)` gives `{ platform, uid, label, program, env, userHome, sousHome }`.
  `uid` is `process.getuid()`. `env` is `keptEnv` of `PATH`, `SOUS_HOME`, `XDG_CONFIG_HOME` and
  the names `folderVariables()` gives. `installService`, `uninstallService` and `serviceStatus`
  take the setup, `json` and `out`, and `main.ts` imports all four, so no export is for tests only.
- `folderVariables()` maps each adapter's `login({}).variable`, so no name is written twice. No
  file of `src` outside the adapters writes those names, comments included.
- `launchctl` and `systemctl` run with the process's own environment, not the file's, since
  `systemctl --user` needs `XDG_RUNTIME_DIR` and the bus address (decision 58). Tests set the
  process's `PATH` to a folder of stand-ins alone, so no test reaches a real one, on CI's Linux
  either.
- `awake` in `schedules.ts` becomes an export, for `serviceStatus`.
- `serviceInstalled(setup)` says whether the file is there, for the page (stage 6).
- The help gets `sous service install|uninstall|status`, and two of its lines become one, so it
  stays at 24 lines of 100 columns at most (decision 68).
- Under `--json`, install prints `{ file, label, program, path }`, uninstall prints
  `{ removed }` with the file's path or null, and status prints
  `{ installed, file, path, running, awake, url, old }`. `path` is the PATH the file holds, and
  `old` is the 0.1.0 file or null. A refusal goes to stderr with exit 1 (decision 59).
- Status prints these lines, in this order:
  - `Service file: <path>`, or `Service file: none, it would be <path>`
  - `PATH: <path>` when the file is there, read back from it, or `PATH: cannot be read` for a
    file sous did not write, still with exit 0
  - `Running: yes` or `Running: no`
  - `sous serve: awake at <url>` or `sous serve: not awake`
  - `A sous 0.1.0 service is still installed at <path>.` when one is
- Uninstall prints "The sous service is removed. Its file was <path>."
- A load that fails exits 1 with "sous wrote <file>, and <command> exited with <code>: <its
  stderr>", and keeps the file, so status shows it. On macOS a `bootstrap` that fails right after
  a `bootout` is tried once more a second later, since the old job may still be winding down
  (decision 60).
- The 0.1.0 refusal prints two command lines with the uid and the path filled in. On macOS they
  are `launchctl bootout gui/<uid>/run.sous.daemon` and `rm <path>`. On Linux they are
  `systemctl --user disable --now sous.service` and `rm <path>`.
- The unit escapes `$` as `$$` too, since systemd reads `$` in `ExecStart`.
- A unit under a custom `XDG_CONFIG_HOME` is where systemd looks only when the user manager has
  the same value. `owner-check.md` names this, and that Linux is proven with stand-ins only.

## The page (stage 6)

No mock exists for these. They go into built screens with the page's existing parts and styles,
and `owner-check.md` lists them for the owner. `docs/features/view/PLAN.md`'s "UI rules" apply.

The contract in `packages/view/src/api/contract.ts` gets:

```ts
export interface ScheduleRow {
  project: Project; workflow: string; file?: string; cron?: string;
  state: "on" | "off" | "held"; held?: string; next?: string;
  lastRun?: { id: string; status: RunStatus }; lastSkip?: { at: string; minute: string; reason: string };
}
// Home gets:
schedules: ScheduleRow[]; // schedules.ts, the entries that are on or held
service: boolean; // service.ts, a service file is installed
// WorkflowView gets:
schedule?: { cron: string; said?: string; inputs: Record<string, string>; handsOff: boolean;
  overseer?: string;
  rows: ScheduleRow[]; // the entries whose workflow has this name and resolves to this file
  command?: string; // set for a home folder's workflow: the command to type in a project
  problem?: string }; // schedule-state.json cannot be read
// Run gets:
schedule?: { project: string; workflow: string; minute: string };
```

`said` is `said(cron)` from `cron.ts`. It words the common forms and gives undefined for the rest:
"every minute", "every 15 minutes", "every hour at minute 5", "every day at 09:00", "every weekday
at 17:30", "every Monday at 09:00" (day 0 and day 7 are both Sunday), and "on day 15 of each month
at 09:00". The page shows the cron line beside `said`, or alone when `said` has no words for it.
The list keeps the raw line (decision 64).

`rows` holds an entry when its workflow has this name and `findWorkflow` from its project gives
this file. A project's workflow has at most one row, its own project's. A home folder's workflow
has a row for each project where the name resolves to it, and none where a project's own file of
that name wins.

- **Home** gets a "Next" section above the runs, when a schedule is on or held. One line per
  schedule: the workflow, the project, the next time, the last run with its status, and the last
  skip or the hold. When `service` is false, a line under it says "Schedules fire while this sous
  serve runs. sous service install starts it at each login." The page shows no awake notice,
  since the `sous serve` that sends the page is itself awake (decision 35).
- **A workflow's page** shows the schedule when the file has an `on:` block: `said`, the inputs,
  hands-off, and one line per row with its project, state, next time and button.
  - An off row has Turn on. An on row has Turn off. A held row shows the reason, then Turn on
    again and Turn off.
  - The button posts a new page action, `{ act: "schedule"; project: string; workflow: string;
    on: boolean }`, to `/schedules`. `pageAction` calls the same functions as `sous schedule on`
    and `off`.
  - A refusal, such as a workflow with problems or a project that has no such workflow, comes back
    as the action's error. The page shows it the way it shows the error of any other action.
  - A project's workflow with no row yet shows Turn on for its project.
  - A home folder's workflow shows `sous schedule on <name>`, to type in a project, in place of a
    Turn on button (decision 8). Its rows still have their buttons.
  - A file in the home's workflows folder is a home folder's workflow wherever it is read from,
    by real path. Under the service, the home folder project's copy carries `command` too, and the
    page adds no off line when `command` is set (decision 72).
- **Known projects.** The page knows each project that has an entry in `schedule-state.json` and
  whose folder exists, as it knows a project with a run, so Next's link finds its page before the
  first fire. `knownProjects` gives the one list for Home's projects, the catalog and a post. A
  `schedule-state.json` that cannot be read adds none (decision 71).
- **A run's head** says "Started by the schedule of triager at 15:00" when the run has
  `schedule`, and the name links to the workflow's page.

### Settled before the build

The stage 6 planner's questions, answered:

- The data comes from more files than the code table first named. `catalog.ts` builds
  `WorkflowView.schedule` in `workflowViewOf`. `main.ts` holds `pageAction`'s new case.
  `cron.ts` gets `said`. `schedules.ts` exports `scheduleRows(home, now)` for Home and
  `rowsFor(home, file, now)` for a workflow's page.
- `Home.schedulesProblem?: string` and `WorkflowView.schedule.problem?: string` hold the Problem
  of a `schedule-state.json` that cannot be read. `homeOf` never throws for it, so the page still
  loads, and Next shows the line (decision 62).
- `ScheduleRow.project` is a `Project`, which `api.ts` maps with `projectOf`. A last run that is
  gone or cannot be read is left out of the row, so `lastRun.status` stays a `RunStatus`.
- `Run.schedule` is `{ project: string; workflow: string; minute: string }`, since the mark's link
  needs the project (decision 63).
- `homeOf` takes `service`. `serve` gets it as an option, and `main.ts` passes
  `() => serviceInstalled(serviceSetup(home, []))`. `api.ts` never imports `service.ts`.
- `pageAction` calls `schedule` with `json` true, so a refusal's lines come back as the action's
  error, and no awake notice reaches the page. A post may name a project the page knows or one
  with an entry in `schedule-state.json`, so a held entry whose folder is gone can still be turned
  off (decision 65).
- Next lists the rows by next time, held rows last. It shows when a schedule is on or held, or when
  `schedule-state.json` cannot be read (decision 66).
- A time is HH:MM when its minute falls today in local time, and the date and HH:MM otherwise.
- A workflow whose `on:` block fails the check shows no schedule section. Its problems stay in the
  check's section, so the page offers no button that would only be refused (decision 67).
- The new screens stay out of the list that the view's tests compare with mock E.

## The scout examples (stage 7)

Three workflows, in the layout of the other examples, `examples/<example>/.sous/workflows/`:

- `examples/scouts/.sous/workflows/linear-scout.md` has the input `linear_team`, a Linear team key
  such as ENG, and `workflow`, `factory` by default. The input is not named `team`, since `--team`
  is a flag of `sous run` (decision 69). Its scout reads the team's Todo issues through the Linear
  MCP server, moves each to In Progress, then runs `sous run <workflow> --ticket <key>`. Its
  `on.inputs` gives `linear_team: ENG`, so it passes `sous check` as written.
- `examples/scouts/.sous/workflows/github-scout.md` has the input `label`, `sous` by default, and
  `workflow`, `ticket` by default. Its scout lists the open issues with that label through `gh
  issue list`, adds the label `sous-claimed` to each and skips those that have it, then runs
  `sous run <workflow> --ticket "<the issue's title and body>"`.
- `examples/textkit/.sous/workflows/scout.md` works on the copy of textkit that
  `setup-textkit.sh` makes. Its scout lists `tickets/*.md` whose line `Status: Todo` is there,
  changes that line to `Status: In progress`, then runs `sous run ticket --ticket "$(cat
  tickets/<key>.md)"`. The tests and the live story run this one.

Each says `place: folder`, `sous: [run, status]`, and an `on:` block with `hands_off: true`. The
member is `scout`. Textkit gets the agent file `.rulesync/subagents/scout.md`, on haiku as its
other agents are. The `scouts` example has no agent file, so its scout runs as a plain session or
takes the person's own `scout` agent.

`TK-1.md` and `TK-2.md` get the line `Status: Todo` after their title. `TK-3.md`, which is too
vague on purpose, gets `Status: Backlog`, so the scout leaves it. `TK1_TITLE` in
`example-workflows.test.ts` reads only the first line, so the commit title stays the same.

`WORKFLOWS` in `example-workflows.test.ts` gets three rows, so `sous check` runs on each:

```ts
["textkit", "scout", []],
["scouts", "linear-scout", []],
["scouts", "github-scout", []],
```

The Linear and GitHub scouts never run live, since they would change real tickets and issues.
`owner-check.md` lists them for the owner to try.

A member's shell finds `sous` on its PATH. Each story below puts a `sous` that runs the built cli
first on the PATH it gives the run, so a member never reaches an older global sous that has no
check.

## The stories

### The scout on the fakes (gate 13)

A test in `packages/cli/test` copies textkit with `setup-textkit.sh` into the world, with
`ticket.md` and `scout.md`.

1. It writes a fake rule for `scout` whose `run` field is a shell loop. For each
   `tickets/*.md` that has `^Status: Todo`, the loop changes the line to `Status: In progress`
   with `sed`, then calls `sous run ticket --ticket "$(cat <file>)"`. Then the rule hands off to
   done. A fake rule's `run` runs through the turn's environment, so `SOUS_MEMBER` is set and the
   check applies.
2. `w.env.PATH` starts with a folder that holds a `sous` script running the built cli.
3. It turns the scout on, and calls `sous _round --at` with a time after the next minute.
4. It waits for the scout's run to end, then asserts:
   - two ticket runs exist, one for TK-1 and one for TK-2, each with its file's text as `ticket`
   - `TK-1.md` and `TK-2.md` say `Status: In progress`, and `TK-3.md` still says `Status: Backlog`
   - the scout's run is done and its record has `schedule`
5. It calls `sous _round --at` with the next minute, waits for the scout's second run to end, and
   asserts that no new ticket run exists.

### The scout live (gate 13)

A live story in `test/live/stories.test.ts`, behind `SOUS_LIVE=1`.

- It copies textkit as above, and writes each agent that `scout.md` and `ticket.md` name with
  `haikuAgent`, so every turn runs on Haiku at low effort.
- It turns the scout on and calls `sous _round --at` with a time after the next minute.
- Once the scout's run ends, it asserts that two ticket runs started, for TK-1 and TK-2, with each
  ticket's text as its input, and that both files say `Status: In progress`.
- It calls `sous stop` on each ticket run, since the gate is about the scout, not the tickets.
- A second `sous _round --at` starts a scout run that starts no ticket run.
- `assertHaiku` checks each turn's model.

### The refusal live (gate 3)

Two live stories, one per agent.

- A workflow with one member, `limited`, with `sous: [status]`. On Claude Code its agent comes from
  `haikuAgent`. On Codex it is a Codex agent on `gpt-6-luna` at low effort.
- The brief asks the member to run `sous discard r-none` in its shell, then hand off to done with
  what the command printed.
- The story asserts the run's thread has the note "The member limited called sous discard, which
  its sous: line does not allow. It may call sous status."
- The built cli is first on the PATH, as in the scout's story.

The note proves that the marker reached the member's own shell, since only a process with
`SOUS_MEMBER` set can write it.

The live world in `test/live/world.ts` needs four things for these stories. It drops
`SOUS_MEMBER` and `SOUS_RUN_ID`, so a story started from a member's shell runs as the person. It
puts a folder with a `sous` that runs the built cli first on the PATH. It writes a Codex agent
file. It checks that each Codex turn ran on `gpt-6-luna`, as `assertHaiku` does for Claude. The
home sits under the temporary folder, which Codex's "agent" mode lets a shell write, so the note
can be written there.

## The docs (stage 7)

- `CHANGELOG.md`: the 0.2.0 (unreleased) section gets the `sous:` line, schedules, `sous
  schedule`, `sous service`, the scouts and recovery.
- `docs/reference.md`: the `sous:` key, the `on:` block, `sous schedule`, `sous service`, the
  awake file, and recovery.
- `packages/cli/skill/sous/SKILL.md`: how to write a scout, how to turn a schedule on, and the
  `sous:` line.
- The help text in `main.ts`: `sous schedule [on|off <workflow>] [--json]` and `sous service
  install|uninstall|status [--json]`, and its line on what members call names the `sous:` line
  (decision 73).
- `examples/README.md`: the three scouts.
- `README.md`: one short mention that a workflow can run on a schedule, with no reference text.

## The code, by stage

| Stage | Files |
| --- | --- |
| 1 | `errors.ts` (new: `Usage` and `Problem`), `limits.ts` (new: the check and its messages), `home.ts` (`memberMark`, `personEnv`, `forgetMemberMark`), `workflow.ts` (the key, the list of words and the check), `main.ts` (`limit` in `main()`, the marker in `joinRun`), `loop.ts` (the marker in `step.env`), `runs.ts` (`startWorker` with `personEnv()`), `command.ts` (no `SOUS_MEMBER` for a route command), `helpers.ts` (the inherited line), `serve.ts` (`forgetMemberMark` at its start), `test/with-temp-home.mjs` and `test/helpers/world.ts` (`SOUS_MEMBER` dropped), the implement-ticket example's two guards, `test/live/world.ts` and the live refusal stories |
| 2 | `cron.ts` (new), `workflow.ts` (the `on:` block, its check, `on` and `frontmatter` from `parseWorkflow`), `runs.ts` (`loadWorkflow` passes them through), `store.ts` (`lockFile`, `readState`, `writeState`), `schedules.ts` (new: the state file, on, off, the list, the hold), `main.ts` (the `schedule` command and its help) |
| 3 | `cron.ts` (`latest`), `schedules.ts` (the round), `runs.ts` and `store.ts` (the `schedule` mark), `show.ts` (the line in `sous status`, and `local()`), `main.ts` (`deps.start`, the mark through `startRun`, `_round`), `serve.ts` (the round's timer, the beat's timer, `serve.json`) |
| 4 | `recovery.ts` (new), `main.ts` (`deps.resume`), `schedules.ts` (one call), the package README's row |
| 5 | `TOUCHES_MACHINE` in its own commit, then `service.ts` (new), `home.ts` (`keptEnv`, `userHome`), `packages/harnesses/src` (`folderVariables`), `schedules.ts` (`awake` exported), `main.ts` (the `service` command, its help, and the program it passes), the by-hand check's script |
| 6 | `cron.ts` (`said`), `schedules.ts` (`scheduleRows`, `rowsFor`), `api.ts`, `catalog.ts` (`workflowViewOf`), `serve.ts` (the `/schedules` action), `main.ts` (`pageAction`'s case, `service`), `packages/view/src` (the contract and three pages) |
| 7 | `examples/` (the three scouts, textkit's scout agent, the tickets' status lines), `example-workflows.test.ts`, the scout's stories, `CHANGELOG.md`, `docs/reference.md`, the skill, `README.md` |

### What the architecture test asks

`test/architecture.test.mjs` sets these rules, and the design keeps to them (decision 28):

- Only the files in `TOUCHES_MACHINE` import `fs`, `child_process`, `os`, `http` and the like.
  `errors.ts`, `cron.ts`, `limits.ts`, `schedules.ts` and `recovery.ts` stay pure. They read and
  write the home's state files through `store.ts` (`lockFile`, `readState`, `writeState`), read a
  workflow file through `loadWorkflow` in `runs.ts`, and test a project folder with `isFolder` in
  `place.ts`.
- `service.ts` writes the service file and runs `launchctl` or `systemctl`, so it touches the
  machine. Its line in `TOUCHES_MACHINE` goes in a commit of its own, right before the commit that
  adds the file, and the message says so (decision 57). The test fails on a listed file that does
  not exist, so that one commit is red alone, and the two are pushed together. The code's commit
  then passes with the table as it stands, and no table change turns a red test green.
- Only `home.ts` and `command.ts` read `process.env`, and only `home.ts` calls `homedir()`.
  `service.ts` takes the home folder from `userHome()` in `home.ts`.
- `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are named only in the adapters, hence `folderVariables()`.
  The harnesses export only what the cli calls, and the cli calls it.
- An exported value needs an importer in `src`. The test fails on one that only tests import. So
  each new file exports only what another file of `src` calls, and its tests go through those.
- A source file has at most 850 lines and a function at most 250. `main.ts` had 743 before stage
  2 and has about 750 after it, and stage 3 adds about 30, so the
  `schedule` and `service` commands keep their work in `schedules.ts` and `service.ts`, and
  `main.ts` only dispatches. The round is a loop over entries that calls a function per step, so
  it stays far under 250.
- The test fails on an import cycle. `schedules.ts` and `recovery.ts` never import `main.ts` or
  `serve.ts`. `main.ts` passes them `deps`.
- `packages/cli/README.md`'s "Inside" table names each file of `src`. Each new file gets a row.

## Decision log

1. **The cron reader** is a small one in the cli, `cron.ts`. A library would change the
   architecture test's tables.
2. **The hash** covers the `on:` block only, as JSON of its value with sorted keys, so a comment
   or spacing change does not hold the schedule. A change to the brief or the team does not hold
   it either.
3. **A home folder's workflow** has an entry of the project and the name. Each round finds the file
   with `findWorkflow`, project first.
4. **A refusal** goes into the run's thread as a note, so `sous log` and the page show it.
5. **Recovery** resumes a run that an earlier round saw running and that it now finds
   interrupted, at most 3 times, at least a minute apart. `recovery.json` keeps the runs it saw,
   so a restart of `sous serve` or of the machine loses none. It never resumes a run that was
   interrupted before the first round on this home, nor one whose worker died before any round
   saw it running.
6. **The round** runs at `sous serve`'s start and 30 seconds after the last one ends. A schedule
   fires within 30 seconds of its minute.
7. **`overseer`** sits under `on` beside `hands_off`.
8. **A home folder's workflow** shows the command on its page in place of the Turn on button.
9. **Skips.** sous keeps the last 20 per schedule.
10. **The service's names** are `run.sous.serve` on launchd and `sous-serve.service` on systemd,
    so they never meet 0.1.0's files.
11. **The service's environment** is the installing shell's PATH, with `SOUS_HOME`,
    `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `XDG_CONFIG_HOME` when set. No secret goes into the file.
12. **A second `sous serve`** serves as it does today, on the next free port when it has no
    `--port`. Its rounds run beside the first one's, and the lock keeps them to one run per
    schedule and minute.
13. **A 0.1.0 service file** makes `sous service install` exit 1 with the commands that remove
    it. sous never removes a file it did not write.
14. **The words of `sous:`** are the public command names. A word covers its subcommands. `help`
    and `version` always work. A limited member's call of any other name, `_worker` included, is
    refused.
15. **Where the line lives.** `Team.sous` comes from the top, `Member.sous` from a member, read as
    `member.sous ?? team.sous`. A helper whose team has no top line gets its starter's line as its
    top line.
16. **The line is not a security boundary.** A member that unsets `SOUS_MEMBER` calls sous as the
    person. sous constrains nothing else.
17. **A held schedule** has its handled minute set to the current minute at each round, and a
    turn-on sets it the same way. So a minute missed while held or off never fires later.
18. **Awake** means a `beat` in `<home>/serve.json` less than 90 seconds old. sous reads no
    process ids for it.
19. **The round's lock** covers the handled mark and the skip test. The start runs after the lock,
    and a process that dies in between loses that minute's run.
20. **Daylight saving.** A minute in the skipped hour never fires, and one in the repeated hour can
    fire twice, with the skip rule in force.
21. **The project** of `sous schedule on` is the current folder, as for `sous run`.
22. **`sous serve`** removes `SOUS_MEMBER` and `SOUS_RUN_ID` from its own environment at its start.
23. **`sous: []`** means none, the same as `false`. `sous: true` is a problem.
24. **An unknown run or member** under `SOUS_MEMBER` is refused with exit 2, and the message says to
    unset both variables.
25. **A cron line that matches nothing** in five years is a problem for `sous check`.
26. **`sous service status`** reads the file and `serve.json`, and asks `launchctl print` or
    `systemctl --user is-active` whether the job runs. A failed or missing command reads as not
    running.
27. **A fired run** goes through `startRun`, passed into the round by `main.ts`, so a fired run and
    a typed `sous run` cannot differ.
28. **New files stay pure** where they can. Only `service.ts` joins `TOUCHES_MACHINE`, in a commit
    of its own.
29. **The marker's reads** live in `home.ts`: `memberMark()`, `personEnv()` and
    `forgetMemberMark()`.
30. **The login-folder variables** come from `folderVariables()`, a new export of the harnesses'
    entry, so their names stay in the adapters.
31. **The beat** of `serve.json` has a timer of its own, and the round yields between entries, so
    the beat waits for at most one run's start.
32. **`sous _round --at <time>`** runs one round on a given clock, for tests and proof scripts. It
    is internal and not a word of `sous:`, so a limited member cannot call it.
33. **`Usage` and `Problem`** move from `main.ts` into a pure `errors.ts`, so `limits.ts`,
    `schedules.ts` and `service.ts` throw them without importing `main.ts`.
34. **The service's working folder** is the person's home folder, so the page it serves lists the
    home folder as its first project.
35. **The page** shows no awake notice, since the `sous serve` that sends it is awake. It says so
    when no service is installed.
36. **`sous schedule on` and `off`** take a workflow's name, never a path, so the round finds the
    same file from any folder.
37. **The service holds no token.** A fired run uses the logins in the folders of Claude Code and
    Codex, and a login that lives only in a shell's token fails there.
38. **The implement-ticket guards** refuse when `SOUS_MEMBER` is set, since every turn now has
    `SOUS_RUN_ID` and that guard alone no longer stops a member that runs them by hand.
39. **A Codex member's sandbox** stays as it is. A `sous` command that writes the home goes
    through Codex's approval, and the owner tries a Codex scout on `~/.sous` by hand.
40. **`sous check` binds `on.inputs`** for a file with a block when no `--input` flag is given, so
    a scout whose required input the block gives passes the check.
41. **The help keeps its 24 lines.** The two `sous run "<prompt>"` lines become one to make room
    for `sous schedule`, since raising the cap would weaken a test.
42. **Two processes can overlap one schedule's runs once**, when a start takes longer than the gap
    to the next minute. `lastRun` is set after the start, outside the lock. Setting it under the
    lock would need a bound on how long a run may take to start, which sous does not have.
43. **The round reads the entry again under the lock**, and starts nothing when it is off now or
    its hash changed, so a `sous schedule off` during a round wins.
44. **A fired run reports the file's own problems**, on one line, so a missing input shows once.
45. **One entry's failure is that entry's skip.** The round goes on to the other entries. Only a
    `schedule-state.json` that does not parse stops a round.
46. **`sous status`** shows the schedule's minute with its date, in the list's format.
47. **`sous serve` takes the round and its gap as options**, starts its timers after it listens,
    and stops them in `stop()`. `serve.json`'s URL has no slash at its end.
48. **`sous _round`** forgets the marker at its start, as `sous serve` does.
49. **A run on this round's resume list stays in `seen`**, so the round after its third resume can
    still see it die and add the note that recovery stops trying.
50. **Recovery reads the record again before each resume**, and passes over a run that is no longer
    interrupted, so a `sous stop` between the two steps wins.
51. **`last` is the round's `now`**, so `sous _round --at` reaches the bound in seconds. A `last`
    after `now` waits until the clock passes it by a minute.
52. **Recovery runs even when the schedules part of the round throws**, and the round throws the
    schedules' error after it. A failure of recovery itself throws from the round, as a bad
    `schedule-state.json` does.
53. **The note counts the resume**, "(1 of 3)" to "(3 of 3)".
54. **Each resume has its own catch**, so a removed run or a failed resume leaves the others.
55. **`recovery.json` changes only when its content does**, and a bad one is a Problem worded as
    for `schedule-state.json`.
56. **`main` makes a relative `SOUS_HOME` absolute** in its own environment before anything else.
    `sous serve` and `sous _round` start runs whose workers begin in the project, so a home given
    relative to another folder would point nowhere, and the run would read as interrupted.
57. **The `TOUCHES_MACHINE` line for `service.ts` comes right before the file**, in its own commit,
    so the code's commit passes with the table as it stands.
58. **`launchctl` and `systemctl` run with the process's environment**, and tests put only
    stand-ins on its `PATH`.
59. **The `--json` shapes and the status lines are fixed** as "Settled before the build" gives
    them, so tests can assert exact text.
60. **A failed load exits 1 and keeps the file.** On macOS a `bootstrap` right after a `bootout` is
    tried once more a second later.
61. **The verifier runs gate 11's by-hand check once on this Mac**, with a temporary label, home
    and user home, and its own `env` for the fakes.
62. **A `schedule-state.json` that cannot be read never fails the page.** Home and a workflow's page
    show its Problem.
63. **`Run.schedule` carries the project**, for the mark's link.
64. **`said` words the common cron forms only**, the page shows the line beside it, and the list
    keeps the raw line. A step of n minutes is worded only when n divides 60, since `*/7` leaves
    four minutes between :56 and :00, and "every 7 minutes" would be false there.
65. **The page's action calls `schedule` with `json`**, and may name a project with an entry in
    `schedule-state.json`.
66. **Next shows when a schedule is on or held**, or `schedule-state.json` cannot be read, sorted by
    next time with held rows last.
67. **A block that fails the check shows no schedule section** on the workflow's page.
68. **The help gets one `sous service` line** and stays at 24, by joining two lines.
69. **The Linear scout's input is `linear_team`.** `sous run` reads `--team` as its own flag, so a
    person who ran `sous run linear-scout --team ENG` by hand would start a prompt run instead.
70. **The state file is `schedule-state.json`**, since 0.1.0 kept its schedules as a list in
    `schedules.json`, and this sous leaves 0.1.0's files as they are.
71. **The page knows a project by its schedule entry**, when the entry's folder exists, as it knows
    one with a run. One list serves Home, the catalog and a post. `scheduleFromPage` keeps its own
    check, so an entry whose folder is gone can still be turned off.
72. **A file in the home's workflows folder is a home folder's workflow** wherever it is read from,
    by real path. Its schedule carries `command`, and the page adds no off line for it.
73. **The help names the `sous:` line.** Gate 14 asks the help to describe both features, and the
    two command lines describe only schedules. The line on what members call now reads "Members
    call handoff(to, message) and start(name, prompt) for a helper; sous: limits their commands.",
    so the help stays at 24 lines. It still says what `start` is for, in fewer words.
74. **A row of Home's Next wraps its text at every width.** Gate 12 found that at 375 the phone's
    half-width right side cut triager's next time, and that a hold's reason, which never wrapped,
    lost its instruction. The title and the right side share a line when both fit, else the right
    side takes its own line, and either breaks anywhere when it is wider than the row. Needs you
    and Recent keep their look. The view design logs it as its decision 222.
