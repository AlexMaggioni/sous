# Schedules and the `sous:` line: goal, plan and process

This describes sous before the step model. `docs/features/steps/DESIGN.md` describes sous now.

This file is the brief for building schedules and the `sous:` line. It holds what the owner
decided, the behavior to build, where it goes in the code, the process, the stages and the gates
that say the work is done. Read it before each stage, and after any loss of context. When the code
and this file disagree, check the code, then fix this file.

The last section, "State", says where the build is. Update it at the end of each stage.

## Goal

A workflow can run on a timer, and a workflow can limit which `sous` commands a member calls. With
those two, a scheduled agent can poll an outside service and start runs, so sous needs no event
triggers.

It is done when every gate at the end of this file holds, `pnpm test` passes, and a pull request
is open on AlexMaggioni/sous with "Build & test" green. Nobody merges it but the owner.

## What the owner decided

These come from the discussion of 2026-12-06. Do not reopen them.

- **Schedules only.** No event triggers, no sources, no code in sous for Linear or GitHub. Polling
  replaces events.
- **A scout is an ordinary workflow.** A scheduled agent polls a service with whatever it has, an
  MCP server or a CLI, and starts other workflows with `sous run` from its shell.
- **sous does not prevent duplicated work.** The outside service does, through its own status. The
  scout moves a Linear ticket to In Progress, or marks a GitHub issue, before it starts the run.
  sous keeps no record of handled items and `sous run` takes no key.
- **The skip rule.** A schedule skips a round only while the run that this schedule started last
  still goes. Runs that the scheduled run started never count. The owner's example is an hourly
  triager that starts a bugfix run for each Todo ticket. The next hour's triager fires when the
  last triager ended, whatever the bugfix runs are doing.
- **Never constrain the agent.** The owner said that constraining agents "was a big issue in the
  past and the cause of lots of bugs". A member keeps its shell, its tools and its MCP servers. Do
  not build a sandbox, tool removal, a `run` tool with an enforced list, or commands that sous runs
  in the agent's place to control it.
- **The `sous:` line is the only limit.** It restricts which `sous` commands a member may call. A
  member with no line may call any, as today.
- **The rest of the plan as the owner read it and liked.** A schedule lives in the workflow's
  frontmatter. It is off until the person turns it on. `sous serve` is the long-lived process that
  fires it, with an install that starts it at login. A missed round runs once after the machine
  wakes. The page shows what runs next. macOS and Linux.

One part the owner read and did not answer is the recovery of a run whose worker died. It is in
the plan as a stage of its own, stage 4. Name it in `owner-check.md` as easy to take out.

## What sous will not have

- A record of handled items, a claim, or a key on `sous run`.
- A check of the caller by its parent processes. Process ids get reused, and a wrong match would
  refuse the person in their own terminal.
- Limits on a command's target, such as "stop only the runs you started" or `run` limited to named
  workflows.
- A `when:` command that decides whether a round runs.
- A way to pass a later event to a run that exists. The run watches its own ticket or pull request.

## The behavior to build

### The `sous:` line

```yaml
sous: false              # at the top: no member of this team may call sous
team:
  triager:
    sous: [run, status]  # this member may call these two
    to: [done]
```

| Value | Meaning |
| --- | --- |
| no line | any sous command, as today |
| `sous: false` | none |
| `sous: [run, status]` | only the ones listed |

- A member's own line wins over the top line.
- `help` and `version` always work.
- The words are sous's command names. `sous check` names a word that is not one.
- A run from a prompt or from `--team a,b` has no line, so its members may call any command.

How it works:

1. Each turn of a member gets `SOUS_RUN_ID` and `SOUS_MEMBER` in its environment. A session that
   the person joins gets them too. The names avoid the words token, key and secret, because Codex
   can drop variables with those words from a shell's environment.
2. The limits come from the run's record, which holds the team as it was when the run started.
   They never come from the workflow file, which sits where the member works.
3. One check runs before `main.ts` dispatches a command.
   - `SOUS_MEMBER` is not set: the caller is the person. Nothing is checked.
   - It is set: sous reads that member's line in the record of `SOUS_RUN_ID` and refuses a command
     that is not listed.
   - It is set and the run or the member does not exist: sous refuses, and says to clear the
     variable to call sous as the person.
4. A refusal exits with code 2 and names what the member may call, such as "The member triager may
   call sous run and sous status. sous discard is not one of them." The person can find the
   refusal in the run afterwards.

Rules that keep the marker where it belongs:

- `SOUS_MEMBER` is the marker, not `SOUS_RUN_ID`. Route commands already get `SOUS_RUN_ID`
  (`command.ts`). They are the author's scripts, sous runs them, and they stay unlimited.
- A new worker starts without both variables. `startWorker` in `runs.ts` spawns with its caller's
  environment today. Without the removal, a run that a scout starts would carry the scout's name,
  and its route commands would be refused as an unknown member. `sous serve` removes them for the
  terminals it opens, and the service file never has them.
- A helper's member with no line of its own takes its starter's line. A helper from a workflow
  with its own lines uses those.
- `test/with-temp-home.mjs` removes `SOUS_RUN_ID` already. It must remove `SOUS_MEMBER` too, so a
  test started from a member's shell runs as a person would.

### A schedule

```yaml
on:
  schedule: "0 * * * *"          # cron, five fields, in the machine's local time
  inputs: { label: bug }
  hands_off: true                # the run does not wait for the person
place: folder
team:
  triager:
    sous: [run, status]
    to: [done]
---
Find the Todo tickets with the label {{label}}. For each one, move it to In Progress, then run
`sous run bugfix --ticket <key>`.
```

- `sous check` names a bad cron line, an unknown key under `on`, an input the workflow does not
  have, and a required input that `on.inputs` leaves out.
- The `yaml` package reads `on` as a plain key, since it follows YAML 1.2. Keep a test that says so.

Turning it on:

- `sous schedule on <workflow>` turns it on for the project of the current folder.
  `sous schedule off <workflow>` turns it off. `sous schedule` lists the schedules with their
  state, the next time, the last run and the last skip. Each takes `--json`.
- A file that declares a schedule does nothing until then. This guards against a workflow file
  the person did not write, such as one that came with a pull.
- An edit to the `on:` block holds the schedule. It fires nothing and shows that it changed, until
  the person turns it on again. sous keeps a hash of the block from turn-on to tell.
- A schedule whose file or project is gone is held with that reason.
- The state lives in the home folder, in one file, with one entry per project and workflow.

Firing:

- One function does a round. It takes the time as an argument, so tests drive it with a fake clock.
- It fires a schedule when a cron minute passed since the last one it handled. It notes the minute
  as handled before it starts the run, under a lock, so two `sous serve` processes start one run.
- A fired run is the same as `sous run <workflow>` with `on.inputs` in the project, with hands-off
  when the block says so. Its record names the schedule that started it.
- **Skip.** If the run this schedule started last is running, waiting for the person or
  interrupted, the round is skipped. sous records the skip with its reason. Done, failed and
  stopped do not skip.
- **Missed.** If several cron minutes passed, the schedule fires once. Nothing from before the
  turn-on fires.
- A round that cannot start, such as a workflow that has a problem now, is recorded as a skip with
  the reason.

### Recovery

The same round resumes a run that shows as interrupted, as `sous resume` does, with its helpers.
It needs a bound, so a worker that dies each time is not started forever. The design sets the
bound. A run left interrupted after it stays visible as such.

### The process that is awake

- `sous serve` runs the round on a timer while it serves the page. `sous serve --no-open` is the
  form a service runs.
- `sous service install` writes a launchd file on macOS or a systemd user unit on Linux and starts
  it. `sous service uninstall` removes it. `sous service status` says whether it runs.
- 0.1.0 had a service named `run.sous.daemon` on launchd and `sous.service` on systemd, and the
  changelog tells people to uninstall it. Give the new one a different launchd label, and decide
  what install does when an old file is still there.
- launchd starts programs with a short PATH. The service must still find `git`, `claude`, `codex`
  and what a scout calls. Decide in the design how the service file gets its PATH.
- A second `sous serve` on the same home takes the next free port today. Only a `--port` that is
  in use fails. Decide what it does when the service already serves.
- `sous schedule` and the page say when nothing is awake, so the person knows that nothing fires.

### The page

- Home lists what runs next: each schedule that is on, its next time, its last run and its last
  skip or hold.
- A workflow's page shows its schedule, its state and a Turn on or Turn off button.
- A run started by a schedule says so in its head.
- No mock exists for these. The owner's rule in `docs/features/view/PLAN.md` asks for a mock
  before any new screen. These are additions to three built screens, so build them in the page's
  existing parts and styles, and list them in `owner-check.md` for the owner to judge. Follow that
  file's "UI rules" section.

### The scout examples

- `examples/` gets a Linear scout that reads through the Linear MCP server and a GitHub scout that
  reads through `gh`. Each claims the item in the service before it runs `sous run`. Each says
  `place: folder`, since a scout changes no code, and sets `sous: [run, status]`.
- A third scout works on `examples/textkit/tickets`, with no outside service. The claim is a
  change to the ticket's file. It is the one the tests and the live story run.
- Never run the Linear or GitHub scout live. It would change real tickets and issues. Check them
  with `sous check` and list them in `owner-check.md` for the owner to try.

## Where it goes in the code

These pointers were true on `main` at 3ecf8d2f. The cli's sources are in `packages/cli/src`.

| What | Where |
| --- | --- |
| The frontmatter's keys | `workflow.ts`: `TOP_KEYS`, `MEMBER_KEYS`, and the reads near line 208 and 266. `helpers: false` is the model for a member's key |
| The team as the run keeps it | `store.ts`: `RunRecord.team`. `RunStatus` is running, waiting, done, failed or stopped |
| A turn's environment | `loop.ts` near line 271: `runEnv(record)` goes into `step.env`, only when it has a variable. `packages/harnesses/src/types.ts` describes `Step.env` |
| A route command's environment | `command.ts` line 42 |
| The worker's start | `runs.ts`: `startWorker`, which spawns with no `env` option. `launchRun` makes a run |
| The commands | `main.ts`: one `switch (name)` near line 633. `resume` and `resumeOne` near line 535 |
| An interrupted run | `show.ts`: `shownStatus` gives `interrupted` when the record says running and the worker's process is gone |
| A helper's start | `helpers.ts`: `startHelper` and `shapeOf` |
| The page's server | `serve.ts`: `serve`, `PageAction`, `actionOf`. `api.ts`: `homeOf`, `runOf` |
| The page | `packages/view/src`: `api/contract.ts`, `pages/home.tsx`, `pages/workflow.tsx`, `pages/run-head.tsx` |
| What a thread holds | `store.ts`: `ThreadItem`, `appendNote`, `appendRefused` |
| The tests | `packages/cli/test`, with `helpers/world.ts` for a home on the fake programs in `test/fakes`. `test/live/stories.test.ts` for the live stories, behind `SOUS_LIVE=1`. `test/browser` for the page's stories |
| The agent's skill and the help | `packages/cli/skill/sous/SKILL.md`, and the help text in `main.ts` |

The old engine's service and triggers are in git history, deleted by a3294b40. Read
`git show a3294b40^:packages/cli/src/commands/service.ts` for how the old launchd and systemd
files were written. Do not port the triggers.

## Choices left to the design

Decide each in `DESIGN.md` and log it. The recommended answer is first.

1. **The cron reader.** Write a small one in the cli: five fields, with `*`, numbers, lists,
   ranges and steps. A library would need a change to the architecture test's tables, in a commit
   of its own.
2. **What the hash covers.** The `on:` block, as the owner read it. Covering the whole file would
   also catch a changed brief, and would ask for a new turn-on after every edit of a scout.
3. **A workflow in the home folder.** The entry is the project and the workflow's name, and the
   file is found at each round by the usual lookup, project first.
4. **Where a refusal shows.** A note in the run's thread, so `sous log` and the page show it.
5. **The bound on recovery.** At most three resumes of a run by the round, a minute apart at
   least.
6. **How often the round runs.** Each 30 seconds.
7. **`overseer` under `on`.** Take it beside `hands_off`, since both are flags of `sous run`.
8. **The Turn on button for a home folder's workflow.** Show the command in place of the button.
9. **How many skips to keep.** The last 20 per schedule.

## Process

1. **Design first.** Write `docs/features/schedules/DESIGN.md`: the behavior above made exact,
   the file formats, and each choice with its number in a decision log. Have the fact-checker
   agent test what it says about the code, and the gate-checker read it against this file's gates.
2. **Tickets.** Cut each stage into tickets. The build-planner agent can do it from the design.
3. **Per ticket.** Tests first, then an implementer, then a reviewer with a fresh context, in a
   review and fix loop until no blocker is left. Then a review of the whole stage. The skills
   `writing-tests`, `implementing`, `reviewing`, `test-change-rules` and `qa-proof` hold the rules.
4. **Never weaken a test.** A test that asserted an old behavior this plan changes is rewritten to
   assert the new one, and the commit says so.
5. **Per gate.** A script in `docs/proof/schedules/` that reruns with no agent, and a report
   beside it. The verifier agent writes them.
6. **Commits.** One per stage at least, with explicit paths in `git add`. Messages end with the
   co-author line the session's instructions give.
7. **Before the push.** `pnpm test` from the repository root. Merge `origin/main` first if it
   moved. PR #12 rewrites the README and may be merged by then.
8. **The pull request.** `git push -u origin schedules`, then open it with
   `GH_TOKEN=$(gh auth token -u AlexMaggioni)` and `--repo AlexMaggioni/sous`. Wait for "Build &
   test" to be green. Do not merge.
9. **`owner-check.md`** in `docs/proof/schedules/` lists each choice made without the owner and
   what to judge by eye or by hand.

## Stages

0. **The design.** `DESIGN.md`, checked as the process says. Commit this file and the design.
1. **The `sous:` line.** The key, the marker in a turn and a joined session, the check, the
   removal at a worker's start, the helper rule, `sous check`. Gates 1 to 3.
2. **The schedule in the file and its state.** The `on:` block, the cron reader, `sous check`,
   `sous schedule on`, `off` and the list, the hold after an edit. Gates 4 and 5.
3. **The round.** Firing, the skip, the missed round, the lock, the run's mark, the timer in
   `sous serve`. Gates 6 to 9.
4. **Recovery.** Gate 10.
5. **The service.** Install, uninstall, status, and the notice when nothing is awake. Gate 11.
6. **The page.** Gate 12.
7. **The scouts and the docs.** The three examples, the story of a scout from start to end, the
   changelog, the skill, the help, `examples/README.md`. Gates 13 and 14.
8. **The pull request.** Gate 15.

## Gates

Each has a script and a report in `docs/proof/schedules/`.

1. A member with `sous: [status]` that calls `sous discard` gets exit code 2 and the message. With
   no line it may. With `sous: false` only `help` and `version` work. A member's line wins over
   the top line. The limits come from the record, so an edit of the workflow file during the run
   changes nothing.
2. A route command that calls `sous` is not limited. A run that a limited member started with
   `sous run` has members and route commands that are not refused under the starter's name. A
   helper with no line takes its starter's.
3. The marker reaches a real shell. A live story on Claude Code, on Haiku at low effort, and one
   on the lightest Codex model, each show a refusal from a member's own shell.
4. `sous check` names a bad cron line, an unknown key under `on`, a wrong word in `sous:`, an
   unknown input and a missing required input.
5. A schedule fires nothing until it is on. `on`, `off` and the list work, with `--json`. An edit
   to the `on:` block holds it until the next turn-on.
6. On a fake clock, a schedule fires at its minute. The run has the block's inputs and hands-off,
   and its record names the schedule.
7. The owner's example holds. An hourly triager starts two bugfix runs and ends. At the next hour
   the bugfix runs still go, and the triager fires. A round is skipped only while the last triager
   runs or waits, and the skip is recorded with its reason.
8. Three missed rounds give one run. Nothing from before the turn-on fires.
9. Two processes that run the round at once start one run.
10. The round resumes a run whose worker was killed, and stops trying at the bound.
11. Install and uninstall write and remove the right file on macOS and on Linux, with stand-ins
    for `launchctl` and `systemctl`. No test loads a real service. Once, by hand on this Mac, a
    service under a temporary label and a temporary home fires a schedule, and is then removed.
12. The page shows what runs next on Home, the schedule and its button on a workflow's page, and
    the mark on a run. It holds at 1440 and 375 wide, in light and dark, with no console error,
    and passes axe.
13. The scout's story passes on the fake programs: a scheduled scout claims two tickets and starts
    two runs, and the next round starts none. It passes once live, on Haiku at low effort, on the
    textkit scout.
14. The changelog, the skill, the help and `examples/README.md` describe both features. The
    Linear and GitHub scouts pass `sous check`.
15. `pnpm test` passes, the pull request is open, and "Build & test" is green.

## Repository rules that apply

- `AGENTS.md` at the root. Read it.
- Tests never write into the real home folder, and never load a real launchd or systemd service.
- Live runs use Haiku at low effort, or the lightest Codex model. Nothing else.
- The architecture test's tables change only in a commit of their own, and never to turn a red
  test green.
- Docs are plain and short, with no emojis. Follow the unslop rules: no em dashes, sentence case,
  plain words, active voice, no colon as a connector.
- The README sells to developers. It names no gap and no roadmap, and holds no reference docs.
  Put the reference where PR #12 put it, and keep the README's mention of schedules short.
- `docs/proof/` and `docs/history/` record past runs. Leave their old names as they are.
- Never commit `.playwright-mcp/` or a `.DS_Store`. Never use a bare `git stash`.
- Never put the owner's email in a commit, a file or a request.

## Decision log

Number each decision in `DESIGN.md`, and add a line here for each. Decisions 1 to 9 take the
recommended answer of "Choices left to the design".

1. The cron reader is `cron.ts`, with no library.
2. The hash covers the `on:` block only.
3. A home folder's workflow has an entry of the project and the name, found at each round.
4. A refusal is a note in the run's thread.
5. Recovery resumes a run that a round saw running, at most 3 times, a minute apart.
6. The round runs each 30 seconds.
7. `overseer` sits under `on`.
8. A home folder's workflow shows the command in place of the button.
9. The last 20 skips per schedule.
10. The service is `run.sous.serve` on launchd and `sous-serve.service` on systemd.
11. The service file holds the installing shell's PATH and the login-folder variables, no secret.
12. A second `sous serve` serves on the next free port, and the lock keeps one run per minute.
13. A 0.1.0 service file stops `sous service install` with the commands that remove it.
14. The words of `sous:` are the public command names, and `help` and `version` always pass.
15. `member.sous ?? team.sous`, and a helper takes its starter's line.
16. The line is not a security boundary.
17. A held schedule's handled minute moves to the current minute, so missed minutes never fire.
18. Awake means a beat in `serve.json` under 90 seconds old.
19. The round's lock covers the mark and the skip test, not the start.
20. Daylight saving follows real minutes.
21. The project of `sous schedule on` is the current folder.
22. `sous serve` drops the marker from its own environment.
23. `sous: []` means none, and `sous: true` is a problem.
24. An unknown run or member under the marker exits 2.
25. A cron line that matches nothing in five years is a problem.
26. `sous service status` asks `launchctl print` or `systemctl --user is-active`.
27. A fired run goes through `startRun`.
28. New files stay pure, and only `service.ts` joins `TOUCHES_MACHINE`.
29. The marker's reads live in `home.ts`.
30. The login-folder variables come from `folderVariables()` in the harnesses.
31. The beat has a timer of its own.
32. `sous _round --at <time>` runs one round on a given clock.
33. `Usage` and `Problem` move into `errors.ts`.
34. The service works in the person's home folder.
35. The page shows no awake notice, only a line when no service is installed.
36. `sous schedule on` and `off` take a name, never a path.
37. The service holds no token.
38. The implement-ticket guards also refuse under `SOUS_MEMBER`.
39. A Codex member's sandbox stays as it is, and the owner tries a Codex scout by hand.
40. `sous check` binds `on.inputs` when no `--input` flag is given.
41. The help keeps 24 lines, and the two prompt lines of `sous run` become one.
42. Two processes can overlap one schedule's runs once, when a start outlasts the gap to the next
    minute.
43. The round reads the entry again under the lock, so a turn-off during a round wins.
44. A fired run reports the file's own problems, on one line.
45. One entry's failure is that entry's skip, and the round goes on.
46. `sous status` shows the schedule's minute with its date.
47. `sous serve` takes the round and its gap as options, and stops its timers in `stop()`.
48. `sous _round` forgets the marker at its start.
49. A run on the round's resume list stays in `seen`, so the note at the bound comes.
50. Recovery reads the record again before each resume, so a stop since the decision wins.
51. `last` is the round's `now`.
52. Recovery runs even when the schedules part of the round throws.
53. The note counts the resume, "(1 of 3)" to "(3 of 3)".
54. Each resume has its own catch.
55. `recovery.json` changes only when its content does.
56. `main` makes a relative `SOUS_HOME` absolute before anything else.
57. The `TOUCHES_MACHINE` line for `service.ts` comes in its own commit, right before the file.
58. `launchctl` and `systemctl` run with the process's environment.
59. The `--json` shapes and status lines of `sous service` are fixed in the design.
60. A failed load exits 1 and keeps the file, with one retry of `bootstrap` on macOS.
61. The verifier runs gate 11's by-hand check once on this Mac.
62. A `schedule-state.json` that cannot be read never fails the page.
63. `Run.schedule` carries the project.
64. `said` words the common cron forms only, and the list keeps the raw line.
65. The page's action calls `schedule` with `json`.
66. Next shows when a schedule is on or held, sorted by next time.
67. A block that fails the check shows no schedule section.
68. The help gets one `sous service` line and stays at 24.
69. The Linear scout's input is `linear_team`, since `--team` is a flag of `sous run`.
70. The state file is `schedule-state.json`, since 0.1.0 kept its schedules as a list in
    `schedules.json`, and this sous leaves 0.1.0's files as they are.
71. The page knows each project with an entry in `schedule-state.json` whose folder exists, as it
    knows one with a run, in one list for Home, the catalog and a post. `scheduleFromPage` keeps
    its own check for an entry whose folder is gone, so that entry can still be turned off.
72. A file in the home's workflows folder is a home folder's workflow wherever it is read from, by
    real path, so its schedule carries `command` and the page adds no off line for it.
73. The help names the `sous:` line, since gate 14 asks the help to describe both features. The
    line on what members call becomes "Members call handoff(to, message) and start(name, prompt)
    for a helper; sous: limits their commands.", and the help stays at 24 lines.
74. A row of Home's Next wraps its text at every width, since gate 12 found its next time and a
    hold's instruction cut at 375. The other rows keep the phone's half-width right side and its
    ellipsis. The view design logs it as its decision 222.

## State

- 2026-12-06. Stage 0 is done. `DESIGN.md` is written, and the fact-checker and the gate-checker
  read it. Their findings are answered in it. The branch `schedules` sits on `main` at 288cf20a,
  in the worktree `tried-use-sous-had-e9b17178`. Next is stage 1, the `sous:` line.
- 2026-12-06. Stage 1 is done, in commits 246dfd6f to f4960419. Each ticket had its review, and the
  stage had one of its own, with no blocker left. Gates 1 to 3 passed at 800971a4, with the scripts
  and reports in `docs/proof/schedules/`. Gate 3 ran live as runs 20261206-203444-8b69 (Claude
  Code, Haiku, low effort) and 20261206-203456-8a88 (Codex, gpt-6-luna, low effort).
- 2026-12-06. Stage 2 is done, in commits 9ecbe2d0 to d76fef97. The stage review found a cron
  bug in the hour that daylight saving repeats, fixed in d76fef97. Gate 4 passed at d76fef97. Gate
  5 waits only for its firing part, which needs `sous _round` from stage 3. The stage 3 gaps are
  answered in `DESIGN.md` (decisions 42 to 48), in 9c9001d6. Next is stage 3, the round.
- 2026-12-06. Stage 3 is under way. Its five tickets are built: `latest` (8f11a32d, f088baf6), the
  run's mark (f7362aa2, c7ad03ed), the round (1c76af3a, bd61b2d4), `sous _round` and the start
  (bc00b3f4, fe470df5), and the timers in `sous serve` (46de9a4f). T1 to T4 passed their reviews.
  T5's review is next, then the stage review, then gates 6 to 9 and the firing part of gate 5,
  whose step 7 in `gate-05.sh` is a placeholder until then.
- 2026-12-06. Stage 3 is done. T5's review fixes are in 193d1a03. The stage review found a
  relative `SOUS_HOME` that a fired run's worker could not find, and a Ctrl-C during serve's first
  round that left `serve.json`, both fixed in 40dc19ae (decision 56). Gates 5 to 9 passed at
  6ad0888b and again at 79188a23. `pnpm test` passed at b4b12c2f, after a stale harnesses test from
  stage 1 was fixed. The stage 4 to 6 gaps are answered in decisions 49 to 55 and 57 to 68. Stage
  4's first ticket, `recovery.ts` and its call in the round, is in aa9376a1 to ec4fed2b, reviewed
  with no blocker left. Next are stage 4's second ticket, stage 5 and stage 6's data, built at once.
- 2026-12-06. Stage 4 is done. The round resumes through `resumeOne` (f857d5e1, 4e88a6db). The
  stage review found that a `sous stop` during the round's resume was undone, fixed in f58f815d
  and 59fcbdcc: `resumeOne` now refuses a run that is no longer interrupted. Gate 10 passed at
  4e88a6db and again at 578fbcbd. A clean shutdown sends SIGTERM, which the worker takes as a stop,
  so only SIGKILL, SIGHUP, a crash or a power cut leave a run to resume (18072051).
- 2026-12-06. Stage 5 is built and reviewed, in 58f634a4 to 116d2178. `serviceInstalled` and its
  test moved to stage 6's action ticket, its only caller. Stage 6's data ticket is in 4295e8a5 to
  d8808f6b, and stage 7's scouts are in 7bded956 to 6011b9b9, each reviewed with no blocker left.
  Under way: stage 6's view, in review, and its action, being built. Gates 11 and 13 are being
  proven. Then stage 6's browser story and gate 12, stage 7's docs and gate 14, and stage 8.
- 2026-12-06. Stage 6's view (d8808f6b to 4fc69fd3) and its action (3900f711 to 90554ad9) are
  built and reviewed with no blocker left. Gates 11 and 13 passed at 116d2178. Gate 13 ran live on
  Haiku, as runs 20261206-224051-c9c1 to 20261206-224115-65f4. The docs agent found that the new
  state file sat at 0.1.0's `schedules.json`, which 0.1.0 kept as a list, so every schedule
  command failed in an upgraded home. It is now `schedule-state.json` (decision 70), in f0be4b01
  to dd6cdfad, and gates 5 to 9 passed again after it. `sous schedule on` for a file with no
  `on:` block reported a missing required input, not the missing block, fixed in 24816613.
  Under way: stage 6's browser story, stage 7's docs, and reviews of the rename and the fix. Then
  gates 12 and 14, the stage reviews of 6 and 7, and stage 8.
- 2026-12-07. Stage 7 is done. Its docs are in a0decc0f, and the stage review left no blocker.
  Its warnings and gate 14's one failure, a help that said nothing of the `sous:` line, are fixed
  in 51e92d01 to 2c428ea9 (decision 73). Gate 14 passed at 2c428ea9. Stage 6's review found two
  blockers and a warning, fixed in a346865b to f2522214 (decisions 71 and 72) and reviewed with no
  blocker left. Gate 12 failed at f2ef62df (741cd663): at 375 wide, Home's Next cuts its next time
  and a hold's reason. Under way: that fix, on a branch from stage 6's fixes. Then gate 12 again,
  and stage 8.
- 2026-12-07. Gates 1 to 14 pass. Gates 1 to 11, 13 and 14 passed again at 6e158ed8 (344b9ab5),
  gates 3 and 13 without their live stories, whose logs stay. Gate 11's list of test files now
  lets stage 6's `serve-service.test.ts` name `launchctl` in a comment. The fix for Next at 375
  took three reviews, each with a blocker in a long name or in the new cut check, and is in
  eb908480 to 87c181a5 (decision 74). Gate 12 passed at 87c181a5 (06281688). Next is stage 8:
  `pnpm test`, the push and the pull request.
- 2026-12-07. Stage 8 is under way. `pnpm test` passed at e71cfd75: the architecture test 14,
  view 461, harnesses 357 and cli 815 with 1 skipped. `origin/main` was still 288cf20a, so
  nothing was merged in. The branch is pushed, and pull request #13 is open on
  AlexMaggioni/sous. Gate 15 holds when its "Build & test" is green. Nobody merges it but the
  owner.
- 2026-12-07. "Build & test" passed on PR #13 at bef58ba9. Gate 15 had no script or report, as
  the process asks of each gate, so `docs/proof/schedules/gate-15.sh` now checks it. It runs
  `pnpm test`, and reads the pull request and its check with `gh`. Next: run it on the pushed
  head and write `gate-15.md`.
- 2026-12-07. Gate 15 passed at 8b840054, with `pnpm test` at the same counts and "Build & test"
  green on that head (`gate-15.md`). All 15 gates hold, and stage 8 is done. PR #13 stays open
  for the owner, who merges it. `owner-check.md` lists what to judge.
