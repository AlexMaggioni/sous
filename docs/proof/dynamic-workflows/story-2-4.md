# Story 2, gate 4: stopping one helper tells the lead, and a resumed helper reaches a waiting lead

Verdict: passed, at commit eef109f3 (tickets 4 and 5, with the fixes after slice 2's QA), on
2026-12-10. The first run, at ffb50a4b, passed the gate's checks and found that a helper's ending
waited for the person's answer to its starter. That finding is now the gate's last criterion, and
it passes. See "First run" below.

> 4. Stopping one helper tells the lead. A lead starts two helpers on long tasks. Stop one with
>    `sous stop <helper>` and show its output line, the lead's next turn prompt with "The helper
>    <name> was stopped before it sent a result." and the note with `sous resume <id>`, and that the
>    lead does not wait for it while the other helper finishes. Then stop the lead's run and
>    `sous resume <lead run>`: the stopped helper stays stopped and the lead gets no second stop
>    message. `sous status --tree <lead run>` and `--json`, before and after, show the tree. Then
>    `sous resume <helper>` brings it back, and its ending reaches the lead once.
>
> The last criterion, from the rerun's brief: while the lead's run waits for the person with its
> question open, `sous resume <helper-a>` and helper-a's ending reach the lead in a turn of its own
> before the person answers, once, and the lead's run then waits for the person again (or ends, if
> the lead chooses). The check fails on the first run's records.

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
4. It saves the lead's state (before-resume.json) and checks that the lead's run waits with its
   question to the person open. Then it runs `sous resume <helper-a>` and waits until helper-a
   ends, its ending is in the lead's thread with a read line, and the lead's run waits again or
   ended. It saves the state again (after-ending.json) and runs `sous wait <lead> --json
   --timeout 30` (wait-again.txt). The person has not answered at this point.
5. It runs `sous tell <lead> "Yes, finish now."` and `sous wait --json` until done.
6. `check-2.mjs stopOne` reads the saved outputs, the records and the lead's Claude Code session
   file.
7. The script runs the same check on the first run's records, taken from commit d84faf4d with
   `git archive`, and wants it to fail on the last criterion.

The log is [story-2-4/run.log](story-2-4/run.log). The saved outputs are:

- [stop-helper.txt](story-2-4/stop-helper.txt), [stop-lead.txt](story-2-4/stop-lead.txt),
  [resume-lead.txt](story-2-4/resume-lead.txt) and
  [resume-helper.txt](story-2-4/resume-helper.txt);
- [tree-before.txt](story-2-4/tree-before.txt), [tree-before.json](story-2-4/tree-before.json),
  [tree-after.txt](story-2-4/tree-after.txt) and [tree-after.json](story-2-4/tree-after.json);
- [before-resume.json](story-2-4/before-resume.json),
  [after-ending.json](story-2-4/after-ending.json) and [wait-again.txt](story-2-4/wait-again.txt);
- the lead's thread before the person answered
  ([lead-thread-before-answer.jsonl](story-2-4/lead-thread-before-answer.jsonl));
- both line files, [could-fail.txt](story-2-4/could-fail.txt), and the records under
  [story-2-4/records](story-2-4/records).

The run took 4 minutes 26 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Two helpers on long tasks | lead run 20261210-025134-d08b (member agent) started helper-a (claude haiku low), run 20261210-025139-cae6, and helper-b (codex gpt-6-luna low), run 20261210-025141-d6f9 | passed |
| `sous stop <helper>` and its output line | exit 0: "Run 20261210-025139-cae6 is stopped." and "Its starter, agent of run 20261210-025134-d08b, gets a message that it stopped." | passed |
| The lead's next turn prompt has the stop text | the lead's thread has #2 from helper-a, "The helper helper-a was stopped before it sent a result.", once. Its Claude Code session has a turn at 07:51:56.261Z with that prompt | passed |
| ... and the note with `sous resume <id>` | that turn's note: "The helper helper-a, run 20261210-025139-cae6, is stopped. sous resume 20261210-025139-cae6 lets it go on. 1 of your 2 helpers still works: helper-b. The message below is from helper-a." | passed |
| The lead does not wait for it while the other finishes | helper-b's result came as #3. Its note says "No helper of yours still works.", so helper-a does not count. The lead then asked the person (#4) and its run waited. Its shell ran no `sous wait` or `sous resume` on helper-a | passed |
| `sous status --tree` and `--json` before | lead waiting, helper-a stopped, helper-b done | passed |
| Stop the lead's run and resume it | `sous stop <lead>`: "Run 20261210-025134-d08b is stopped.", "Its helper helper-a, run 20261210-025139-cae6, is stopped.", "Its helper helper-b, run 20261210-025141-d6f9, is done." `sous resume <lead>`: "Run 20261210-025134-d08b goes on.", with no line for helper-a | passed |
| The helper stays stopped, and no second stop message | after the resume, the tree and its JSON show helper-a stopped. The lead's thread has one stop message, before and at the end | passed |
| `sous resume <helper>` brings it back | "Run 20261210-025139-cae6 goes on." helper-a ended done at 07:55:45.997Z, with 15 lines in lines-a.txt | passed |
| Its ending reaches the lead once | the lead's thread has helper-a's result once, as #5. The lead's entry has `delivered` equal to helper-a's endedAt. The lead's run ended done | passed |
| Last criterion: the lead's run waits for the person, its question open, when the helper is resumed | before-resume.json, at 07:54:18.128Z: `"leadStatus":"waiting","open":[4]`, and the person had not answered | passed |
| ... the ending reaches the lead before the person answers | helper-a's result entered the lead's thread as #5 at 07:55:46.069Z, 72 milliseconds after helper-a ended. The lead read it at 07:55:50.230Z. The person answered as #7 at 07:55:54.214Z | passed |
| ... in a turn of its own, once | one turn of the lead, at 07:55:49.060Z, took the result. Its inputs are the note "The helper helper-a, run 20261210-025139-cae6, is done. No helper of yours still works. The message below is from helper-a." and the result. It holds no message from the person | passed |
| ... then the lead's run waits for the person again, or ends | after-ending.json, at 07:55:53.884Z: `"leadStatus":"waiting","open":[4,6]`, the ending read, and no answer from the person. `sous wait <lead> --json --timeout 30` exited 3 with the lead's new question, #6: "No helper of mine still works. Two helpers sent a result. ... Should I finish now?" | passed |
| The check fails on the first run's records | `check-2.mjs stopOne` on the records at d84faf4d exited 1, with the 5 FAIL lines listed below | passed |

## Dynamic

No workflow file named the helpers, their number or their settings. The lead's run came from a
prompt, and the check found no workflow file in the project or the home before or after the run.
The lead started both helpers with its start tool in turn 1, each with harness, model and effort
in `set` and a why of its own. Each helper's record was made after its call, with the call's why,
and the lead's `helpers` entries match the two calls. The lead's two questions to the person came
from its own handoffs.

## Could the script fail

The script's last step ran `check-2.mjs stopOne` on the first run's records at d84faf4d. It exited
1 with these FAIL lines ([could-fail.txt](story-2-4/could-fail.txt)):

```
FAIL when sous resume 20261210-013701-4afb ran, at undefined, the lead's run was undefined, with its question(s) to the person open: undefined (before-resume.json)
FAIL helper-a's result entered the lead's thread as #6 at 2026-12-10T06:40:33.159Z, before the person answered
FAIL the lead read it at 2026-12-10T06:40:37.156Z, before the person answered
FAIL that turn, at 2026-12-10T06:40:35.725Z, is its own: it has the note "The helper helper-a, run 20261210-013701-4afb, is done." and the result, comes before the person's answer, and holds no message from the person:
FAIL then, at undefined, with no answer from the person yet, the lead's run was undefined, with undefined open, and sous wait <lead> printed ""
```

The first run saved no before-resume.json or after-ending.json, so the first and last lines fail
for that reason. The middle three fail on the records alone. In the first run, the person answered
as #5 at 06:40:33.038Z, before helper-a's result came as #6. The lead's turn at 06:40:35.725Z
held "An earlier message to you, from person: Yes, finish now." with the result. The step passes
only when the check exits 1 and both the "before the person answered" and the "is its own" lines
fail.

## An earlier attempt of this rerun

The first attempt of this rerun, started at 07:41:52Z, never reached the last criterion. helper-b
on gpt-6-luna handed its result with `handoff(to: "person")`, not to done. In a helper run that
handoff is a question to the starter. sous answered "Handed to agent, which started this run and
answers in the person's place. End your turn now." helper-b then tried `handoff(to: "done")`, and
sous refused it with "You handed off already in this turn, and a turn hands off once."

The lead's turn had the note "The helper helper-b, run 20261210-024207-4bbc, asks the question
below and waits for your answer. Answer with: sous tell 20261210-024207-4bbc "<answer>". ...
helper-b waits for your answer." The lead's prompt said to end its turn while a helper still
works, so it waited for helper-b, and helper-b waited for the lead. The step that waits for
helper-b's ending failed after 400 seconds, and so did every later step that needed the lead to
ask the person. The script was then stopped, and its exit trap stopped the runs and removed the
world.

sous did what its words say, so this was the models and the script's prompt, not the product. The
script now names done in the helpers' job and tells the lead to answer a helper's question. No
check changed:

```diff
-TASK='... After the last line, hand your result to your starter with handoff, saying how many lines FILE has.'
+TASK='... After the last line, hand your result with handoff to done, which gives it to your starter, saying how many lines FILE has.'
-  ... When no helper of yours still works, ask the person with handoff to person whether to finish, ...
+  ... If a helper asks you a question, answer it with sous tell as its note says. When no helper of yours still works, ask the person with handoff to person whether to finish, ...
```

The run recorded above is the second attempt, with the changed prompts.

## First run

The first run was at ffb50a4b, on 2026-12-10, and d84faf4d holds its record: this file,
`story-2-4/run.log`, `story-2-4/finding.json`, its saved outputs and its records under
`docs/proof/dynamic-workflows/story-2-4/`. It passed every case of the gate as the first brief gave
it. It also found that a helper's ending waited for the person's answer to its starter. With the
lead's run waiting for the person, `sous resume <helper-a>` started only helper-a's worker. helper-a
ended at 06:39:30.502Z, but its result entered the lead's thread only at 06:40:33.159Z, 121
milliseconds after the person answered. The lead read both in one turn. eef109f3 fixed this:
`resume()` in packages/cli/src/main.ts now calls `startWaitingStarter` (packages/cli/src/helpers.ts:297).

Each run of the script clears `story-2-4/`, so this rerun's files replace the first run's there.
This record cites the first run's files at d84faf4d, and the script's last step reads them from
that commit.

## Notes

- Models: the lead on Sonnet at low effort (claude-sonnet-5-5, 11 answers), helper-a on Haiku at
  low effort (claude-haiku-5-5, 21 answers), helper-b on gpt-6-luna at low effort (1 turn).
- `redact` in `world.sh` cuts paths in the real home from the log and the records. None was in
  this run's files.
- helper-a's result says "Line 3 was declined once by the user, then written after you asked to
  continue." The stop came during its third command. helper-a's transcript gives that command's
  result as Claude Code's "The user doesn't want to take this action right now.", and its resumed
  turn, with the prompt "Continue the task.", ran the command again. lines-a.txt has each line
  once.
