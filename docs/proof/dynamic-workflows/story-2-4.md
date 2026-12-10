# Story 2, gate 4: stopping one helper tells the lead, and a tree resume leaves it stopped

Verdict: passed, at commit ffb50a4b (tickets 4 and 5), on 2026-12-10. The run also answers the
review's open question about a starter that waits for the person: see the finding below.

> 4. Stopping one helper: two long helpers; `sous stop <helper>`, then its output line, the lead's
>    next turn prompt with "The helper <name> was stopped before it sent a result." and the note
>    naming `sous resume <id>`, and the lead does not wait for it while the other finishes. Then
>    stop the lead's run and `sous resume <lead run>`: the helper stays stopped and the lead gets
>    no second stop message (`sous status --tree <lead run>` and `--json` before and after). Then
>    `sous resume <helper>` brings it back, and its ending reaches the lead once.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-2-4.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins, in a temporary scratch git project with its own `SOUS_HOME` (`world.sh`). A lead on
Sonnet at low effort, with the person in the run, starts helper-a on Claude Code (Haiku, low),
which writes 15 lines to lines-a.txt with `sleep 4` before each, and helper-b on Codex
(gpt-6-luna, low), which writes 10. Each timing step waits on a record or a file:

1. When lines-a.txt has two lines, the script runs `sous stop <helper-a>` and waits until the
   lead's thread has a read line for the stop message.
2. It waits until helper-b is done and the lead's run waits for the person.
3. It saves `sous status --tree` and `--tree --json`, runs `sous stop <lead>` and
   `sous resume <lead>`, waits until the lead waits again, and saves the tree again.
4. It runs `sous resume <helper-a>` while the lead waits for the person, waits until helper-a
   ends, then watches the lead's thread for 60 seconds and writes what it saw to finding.json.
5. It runs `sous tell <lead> "Yes, finish now."` and `sous wait --json` until done.

`check-2.mjs stopOne` reads the saved outputs, the records and the lead's Claude Code session
file. The log is [story-2-4/run.log](story-2-4/run.log). The saved outputs are
[stop-helper.txt](story-2-4/stop-helper.txt), [tree-before.txt](story-2-4/tree-before.txt),
[tree-before.json](story-2-4/tree-before.json), [stop-lead.txt](story-2-4/stop-lead.txt),
[resume-lead.txt](story-2-4/resume-lead.txt), [tree-after.txt](story-2-4/tree-after.txt),
[tree-after.json](story-2-4/tree-after.json), [resume-helper.txt](story-2-4/resume-helper.txt),
[finding.json](story-2-4/finding.json), the lead's thread before the person answered
([lead-thread-before-answer.jsonl](story-2-4/lead-thread-before-answer.jsonl)), both line files,
and the records under [story-2-4/records](story-2-4/records). It took 3 minutes 44 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Two long helpers | lead run 20261210-013657-7588 started helper-a (claude haiku low), run 20261210-013701-4afb, and helper-b (codex gpt-6-luna low), run 20261210-013703-bf56 | passed |
| `sous stop <helper>` and its output line | exit 0: "Run 20261210-013701-4afb is stopped." and "Its starter, agent of run 20261210-013657-7588, gets a message that it stopped." | passed |
| The lead's next turn prompt has the stop text | the lead's thread has #2 from helper-a, "The helper helper-a was stopped before it sent a result.", once. Its Claude Code session has a turn at 06:37:19.171Z with that prompt | passed |
| ... and the note naming `sous resume <id>` | that turn's note: "The helper helper-a, run 20261210-013701-4afb, is stopped. sous resume 20261210-013701-4afb lets it go on. 1 of your 2 helpers still works: helper-b. The message below is from helper-a." | passed |
| The lead does not wait for it while the other finishes | helper-b's result came as #3. Its note says "No helper of yours still works.", so helper-a does not count. The lead then asked the person (#4) and its run waited. Its shell ran no `sous wait` or `sous resume` on helper-a | passed |
| `sous status --tree` and `--json` before | lead waiting, helper-a stopped, helper-b done | passed |
| Stop the lead's run and resume it | `sous stop <lead>`: "Run 20261210-013657-7588 is stopped.", "Its helper helper-a, run 20261210-013701-4afb, is stopped.", "Its helper helper-b, run 20261210-013703-bf56, is done." `sous resume <lead>`: "Run 20261210-013657-7588 goes on." with no line for helper-a | passed |
| The helper stays stopped, and no second stop message | after the resume, the tree and its JSON show helper-a stopped. The lead's thread has one stop message, before and at the end | passed |
| `sous resume <helper>` brings it back | "Run 20261210-013701-4afb goes on."; helper-a ended done at 06:39:30.502Z with 15 lines in lines-a.txt | passed |
| Its ending reaches the lead once | the lead's thread has helper-a's result once, #6. The lead's entry has `delivered` equal to helper-a's endedAt, and a turn of the lead has the note "The helper helper-a, run 20261210-013701-4afb, is done." The run ended done | passed |

## Finding: a helper's ending waits for the person's answer to its starter

The review asked whether a helper's ending, question or stop reaches its starter's next turn while
the starter's own run waits for the person. Gate 4 puts the run in that state: the lead's run was
waiting with its question to the person open (#4) while `sous resume <helper-a>` ran and helper-a
ended. The lead did not get the ending until the person answered.

[finding.json](story-2-4/finding.json), written 61 seconds after helper-a ended:

```json
{"leadStatus":"waiting","seconds":61,"endingsThen":0,"deliveredThen":"2026-12-10T06:37:19.067Z","helperEndedAt":"2026-12-10T06:39:30.502Z","at":"2026-12-10T06:40:32.879Z"}
```

The lead's thread at the end ([records](story-2-4/records/20261210-013657-7588/messages.jsonl)):

```
{"seq":4,"from":"agent","to":"person","text":"No helper is still working. ... Should I finish?","at":"2026-12-10T06:38:05.874Z"}
{"seq":5,"from":"person","to":"agent","text":"Yes, finish now.","at":"2026-12-10T06:40:33.038Z"}
{"read":4,"at":"2026-12-10T06:40:33.039Z"}
{"seq":6,"from":"helper-a","to":"agent","text":"lines-a.txt is done. It has 15 lines, ...","at":"2026-12-10T06:40:33.159Z"}
{"read":5,"at":"2026-12-10T06:40:37.156Z"}
{"read":6,"at":"2026-12-10T06:40:37.156Z"}
```

helper-a ended at 06:39:30.502Z. Its result entered the lead's thread at 06:40:33.159Z, 121
milliseconds after the person's answer, and the lead read both in the same turn. The code agrees:

- `deliverHelpers` (packages/cli/src/helpers.ts:253) writes a helper's ending, and it runs only in
  the starter's own loop (packages/cli/src/loop.ts:166).
- `sous resume <helper>` starts only the helper's worker (packages/cli/src/main.ts:584-606,
  packages/cli/src/runs.ts:299).
- A waiting run gets a worker only from a tell (packages/cli/src/main.ts:425), a join (main.ts:568)
  or a resume of that run.

The same holds for a question from the resumed helper: `forwardQuestions`
(packages/cli/src/helpers.ts:326) also runs only in the starter's loop, so the helper would wait
for its starter while the starter waits for the person. A stop of the resumed helper while the
starter waits would be written to the starter's thread by `tellStopped` (helpers.ts:275), but no
worker reads it until the person answers. The design says this for a question
(docs/features/dynamic-workflows/DESIGN.md:474-475): "After `sous resume <helper>` while its
starter is stopped, the question waits for the starter's resume, or for the person." It says
nothing of a starter that waits for the person. Nothing tells the person either: `sous resume
<helper>` printed only "Run 20261210-013701-4afb goes on.", and `sous wait <lead>` shows only the
lead's question.

Gate 5 covers the other case: a helper stopped while its starter's question to the person is open
but another helper is still pending. There the starter's worker runs, and the stop reached the
lead's next turn at once.

## Dynamic

No workflow file named the helpers, their number or their settings. The lead's run came from a
prompt, and the check found no workflow file in the project or the home before and after. The
lead started both helpers with its start tool in turn 1, each with harness, model and effort in
`set` and a why of its own. Each helper's record was made after its call, with the call's why,
and the lead's `helpers` entries match the two calls. The lead's question to the person came from
its own handoff.

## Could the script fail

- `check-2.mjs stopOne` run on the same records with helper-b, which ended done, named as the
  stopped helper, failed 9 checks and exited 1 ([could-fail.txt](story-2-4/could-fail.txt)).
- The first run of the script waited for the finding with a condition that was read once, not on
  each poll. It was stopped by its pid before it reached the checks, and the condition is now a
  function `until_` calls on each poll.

## Notes

- `redact` in `world.sh` cuts paths in the real home from the log and the records. None was in
  this run's files.
- Models: the lead on Sonnet at low effort, helper-a on Haiku at low effort, helper-b on
  gpt-6-luna at low effort.
