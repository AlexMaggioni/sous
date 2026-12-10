# Story 2, gate 3: a tell sent mid-turn reaches the helper

Verdict: passed, at commit ffb50a4b (tickets 4 and 5), on 2026-12-10.

> 3. Tell mid-turn: the helper has a long task. `sous tell <helper>` once as the person and once
>    from the lead's shell. The helper's session or turn record shows the text arrived in the same
>    turn, named its sender, and changed what the helper did. On Claude Code and on Codex.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-2-3.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins, in a temporary scratch git project with its own `SOUS_HOME` (`world.sh`). A hands-off
lead on Sonnet at low effort starts two helpers:

- helper-claude on Claude Code (Haiku, low) writes ten lines to lines-claude.txt;
- helper-codex on Codex (gpt-6-luna, low) writes ten lines to lines-codex.txt.

Each runs `sleep 6; echo "line N" >> <file>` as one command per tool call. The lead's prompt asks
it to wait in its own shell until each file has three lines, then run `sous tell <helper run>`
asking the helper to write LEAD-4419 before its next numbered line. The script waits on each file
until it has five lines, then runs `sous tell <helper run>` as the person, asking for PERSON-7731.
It waits for the lead's run to end, keeps the records and the two files, and
`check-2.mjs midTurn` reads them with each helper's transcript, Claude Code's session file and
Codex's rollout. The log is [story-2-3/run.log](story-2-3/run.log), with
[lines-claude.txt](story-2-3/lines-claude.txt), [lines-codex.txt](story-2-3/lines-codex.txt),
[tree.txt](story-2-3/tree.txt) and the records under [story-2-3/records](story-2-3/records). It
took 1 minute 49 seconds.

## Cases

Lead run 20261210-014206-cbe5; helper-claude is run 20261210-014219-d94f, helper-codex run
20261210-014220-942e. Each row's tell was read with `steered: true` in the helper's thread, and
each helper did all its work in turn 1.

| Case | What proves it | Result |
| --- | --- | --- |
| Claude Code, the lead's tell, in the same turn | the lead's shell ran `sous tell 20261210-014219-d94f "..."` and got "Sent to helper-claude." The message #2 came at 06:42:45.867Z with `by {"run":"20261210-014206-cbe5","member":"agent"}`. The helper's transcript has it as a user line in turn 1, after 4 tool calls and before 10 more. Claude Code's session file has a `queue-operation` remove with reason `absorbed_mid_turn` at 06:42:51.447Z | passed |
| ... named its sender | the text that reached the helper begins "The message below is from agent, which started this run." | passed |
| ... changed what it did | a later call in turn 1 ran `echo LEAD-4419 >> lines-claude.txt`; the file has LEAD-4419 between line 4 and line 5 | passed |
| Claude Code, the person's tell, in the same turn | `sous tell 20261210-014219-d94f "..."` from the script, #3 at 06:42:53.555Z with no `by`. A user line in turn 1 after 6 calls and before 8 more, and an `absorbed_mid_turn` queue-operation at 06:43:00.588Z | passed |
| ... named its sender | it has no sender sentence. Claude Code takes it as a message from its user, which is the person | passed |
| ... changed what it did | a later call ran `echo PERSON-7731 >> lines-claude.txt`; the file has it between line 5 and line 6 | passed |
| Codex, the lead's tell, in the same turn | the lead's shell got "Sent to helper-codex."; #2 at 06:42:48.021Z with `by` naming agent. A user line in turn 1 after 3 calls and before 12 more. Codex's rollout has it as a user input in the running turn | passed |
| ... named its sender | the rollout's input begins "The message below is from agent, which started this run." | passed |
| ... changed what it did | a later call ran `/bin/zsh -lc 'echo LEAD-4419 >> lines-codex.txt'`; the file has it between line 4 and line 5 | passed |
| Codex, the person's tell, in the same turn | #3 at 06:42:55.795Z with no `by`. A user line in turn 1 after 5 calls and before 10 more, and a user input in the rollout | passed |
| ... named its sender | no sender sentence, as for a message from the person | passed |
| ... changed what it did | a later call ran `echo PERSON-7731 >> lines-codex.txt`; the file has it between LEAD-4419 and line 5 | passed |

## Dynamic

No workflow file named the helpers, their number or their settings: the lead's run came from a
prompt, and the check found no workflow file in the project or the home before and after. The
lead started both helpers with its start tool in turn 1, and each helper's record matches its
call. The lead's two `sous tell` calls ran in its own shell in turn 1, and the `by` on each
helper's message names that run and member.

## Could the script fail

- `check-2.mjs midTurn` on the same records with the person's and the lead's marks swapped failed
  4 checks and exited 1 ([could-fail.txt](story-2-3/could-fail.txt)).
- The script failed three times before this run, each time on the script:
  1. On Claude Code, the check looked for the mid-turn message as a user message in the session
     file. Claude Code keeps it as a queued command with a `queue-operation` remove line whose
     reason is `absorbed_mid_turn`. The check now reads that line. Codex passed as it was.
  2. In the run at 06:37 ([earlier-runs/run-0637.log](story-2-3/earlier-runs/run-0637.log)), both
     tells reached both helpers in turn 1, with `steered: true`. helper-codex's rollout has both
     as user inputs, but the model went on with its numbered lines and never wrote "Write the line
     LEAD-4419 to your file now". The lead then handed to done with the result "Placeholder" after
     helper-claude's result alone, and sous stopped helper-codex as its starter ended. The tells
     now name the exact command and when to run it, and the lead's prompt says to hand to done
     only after both results. The check is the same.
  3. In the run at 06:39 ([earlier-runs/run-0639.log](story-2-3/earlier-runs/run-0639.log)), all
     cases passed, but the check counted the lead's shell calls that held `sous tell` and needed
     two. The lead put both tells in one call. The check now needs, for each helper, a call that
     runs `sous tell <its run>` and prints "Sent to <its member>.", which checks more than the
     count did ([check-fix.diff](story-2-3/check-fix.diff)).

## Notes

- "Named its sender": the lead's tell names it with the sentence sous adds. The person's tell has
  no sentence, and each program shows it as its user's message, the way a person's message comes
  in a session opened by hand.
- `redact` in `world.sh` cuts paths in the real home from the logs and records. None was in this
  run's files.
- Models: the lead on Sonnet at low effort, helper-claude on Haiku at low effort, helper-codex on
  gpt-6-luna at low effort.
