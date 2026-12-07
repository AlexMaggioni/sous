# Gate 13: the scout's story

Verdict: passed, at commit 116d2178. Live story 20 passed once on 2026-12-07, on haiku at low
effort. The steps without the live story passed again at 6e158ed8, in
[gate-13/offline.log](gate-13/offline.log).

> 13. The scout's story passes on the fake programs: a scheduled scout claims two tickets and
>     starts two runs, and the next round starts none. It passes once live, on Haiku at low effort,
>     on the textkit scout.

The scout and the two stories are the ones `DESIGN.md` gives under "The scout examples (stage 7)",
"The scout on the fakes (gate 13)" and "The scout live (gate 13)".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-13.sh                # the part on the fake programs
SOUS_LIVE=1 bash docs/proof/schedules/gate-13.sh    # and live story 20
```

The fake part runs the built `packages/cli/dist/cli.js` on the fake claude, in a temporary home
(`world.sh`), in Tokyo time, which has whole hours. The project is a copy of `examples/textkit`
made by `examples/setup-textkit.sh`, so it holds the real `scout.md` and `ticket.md`. The scout's
fake turn runs a shell loop, as a model's Bash call would. For each ticket whose line says
`Status: Todo`, the loop changes the line to `Status: In progress` with `sed`, then calls
`sous run ticket --ticket "$(cat <file>)"`. The loop runs with the turn's environment, so
`SOUS_MEMBER` is set and the scout's `sous: [run, status]` line applies. Each ticket run's first
turn holds, so the ticket runs still run when the next round comes. The fake clock is
`sous _round --at <time>`, worked out from the `handled` that `sous schedule on` wrote. Then the
script runs `packages/cli/test/scout.test.ts`.

With `SOUS_LIVE=1` it also runs story 20 alone, from `packages/cli`:

```sh
env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 \
  ../../node_modules/.bin/tsx --test --test-name-pattern "story 20:" test/live/stories.test.ts
```

Story 20 gives every member of `scout.md` and `ticket.md` an agent on haiku at low effort, and
spends tokens on nothing else. It uses your own login, and Claude Code keeps its sessions in your
`CLAUDE_CONFIG_DIR`.

The script stops each ticket run with `sous stop`, then checks that no worker of its runs and no
process in their groups is left. A trap kills any that is on exit, failure included. It writes
[gate-13/run.log](gate-13/run.log), the live story's whole output to
[gate-13/live.log](gate-13/live.log), and copies each live run's record and thread to
`gate-13/live-<run>/`. It exits non-zero when any step fails. The fake part takes about 6 seconds,
and the live story took 33 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Fakes: a scheduled scout | step 1: `sous schedule on scout`, then `sous _round --at 04:01Z`, a minute after the next top of the hour. The round prints one id, `20261207-124045-14c4`, a run of `scout`. It ends done, with `handsOff: true` and `schedule: {"project":"<project>","workflow":"scout","minute":"2026-12-07T04:00:00.000Z"}`. `sous status` prints "Started by the schedule of scout at 2026-12-07 13:00." | passed |
| Fakes: it claims two tickets | step 1: before the round TK-1.md and TK-2.md say `Status: Todo` and TK-3.md says `Status: Backlog`. After it TK-1.md and TK-2.md say `Status: In progress`, and TK-3.md still says `Status: Backlog`. `git status` shows only the two tickets changed | passed |
| Fakes: it starts two runs | step 1: the home holds two runs of `ticket`, `20261207-124045-2126` and `20261207-124046-f12e`. Their `inputs.ticket` are the texts of TK-1.md and TK-2.md as they are after the claim, one each, with `Status: In progress`. The scout's thread has no refusal note, and its `sous run` calls printed nothing on stderr | passed |
| Fakes: the next round starts none | step 2: with the two ticket runs still running, `sous _round --at 05:00Z` prints one new id, `20261207-124047-e370`, a run of `scout` with the minute 05:00Z. It ends done. The ticket runs are the same two, the home holds four runs, and the tickets' files are as they were | passed |
| Fakes: nothing left running | step 2: `sous stop` on each ticket run exits 0 and its status is stopped. Step 3: no worker of the world's runs, and no process in their groups, is alive | passed |
| Fakes: the test | step 4: `scout.test.ts` passed 1 of 1 | passed |
| Live: the textkit scout on haiku at low effort | step 5, story 20 alone: "pass 1", "fail 0", 33.4 s. `assertHaiku`: "4 sessions, 27 answers, all on claude-haiku-5-5; 12 tool calls, none to advisor". Each record names haiku and low for each member | passed |
| Live: a scheduled scout claims two tickets and starts two runs | run [20261206-224051-c9c1](gate-13/live-20261206-224051-c9c1), done, with `schedule` minute 04:00Z and `handsOff: true`. The scout ran step 2 of `scout.md` once per ticket, word for word, and handed off "tickets/TK-1.md: run 20261206-224102-c3e0" and "tickets/TK-2.md: run 20261206-224103-ab4b". Both ticket runs have the claimed text, with `Status: In progress`. TK-1.md and TK-2.md say `Status: In progress`, and TK-3.md says `Status: Backlog`. The story stopped the ticket runs once each had an answer | passed |
| Live: the next round starts none | run [20261206-224115-65f4](gate-13/live-20261206-224115-65f4), done, with `schedule` minute 05:00Z. It handed off "No ticket is ready. `grep -l '^Status: Todo$' tickets/*.md` matched no file, so I started no runs and changed no files." The home holds the same two ticket runs | passed |
| Live: nothing left running | step 6: no worker of the live runs, and no process in their groups, is alive | passed |

The fake part ran twice at 116d2178, and every step passed both times. The live story ran once, in
the second run, with `SOUS_LIVE=1`. The log is from that run.

## Could the script fail

In a scratch copy of the repository, one change at a time:

- `scout.md` says `sous: [status]`: steps 1, 2 and 4 failed. The scout's thread had "The member
  scout called sous run, which its sous: line does not allow. It may call sous status."
- TK-3.md says `Status: Todo`: steps 1 and 4 failed, with three ticket runs and "WANT two ticket
  runs".
- The script skips `sous stop`: step 3 failed, and named the two workers and their fake claudes.
  The trap killed them, and none was left after.

The copy was deleted, and the code was not changed.

## Coverage

- On the fakes, the scout's turn is the rule's shell loop, not `scout.md`'s brief. The loop does
  what step 2 of the brief asks. The live story is the one that runs the brief.
- On the fakes, the second scout hands off the rule's fixed message, "Started a ticket run for each
  Todo ticket.", although it started none. What proves the case is the run list, not the message.
- The live story leaves its world folder under the temporary folder, as every live story does, and
  Claude Code keeps the four sessions in `CLAUDE_CONFIG_DIR`. No process of it is left.
