# Gate 6: a schedule fires at its minute

Verdict: passed, at commit 6ad0888b, and again at 79188a23 and 6e158ed8.

> 6. On a fake clock, a schedule fires at its minute. The run has the block's inputs and hands-off,
>    and its record names the schedule.

The round, the run's mark and the fake clock are the ones `DESIGN.md` gives under "The round", "A
round on a given clock" and "The timer and the awake file".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-06.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs, in a new temporary home per case
(`world.sh`), in Tokyo time, which has whole hours. The fake clock is `sous _round --at <time>`.
`sous schedule on` stamps `handled` from the real clock, so the script reads `handled` back from
`schedule-state.json` and works out each round's time from it. The workflow `scout` has two inputs,
`label` (default `feature`) and `team` (default `platform`), and the block `schedule: "*/15 * * *
*"`, `inputs: { label: bug }` and `hands_off: true`. Step 3 runs a real `sous serve` on a free port
(or `$PORT`), stops it in a trap by its process id and its port, and checks that nothing listens on
the port after. Then the script runs the two test files that cover the gate. It writes what each
command ran and what came back to [gate-06/run.log](gate-06/run.log), and exits non-zero when any
step fails. It takes about 40 seconds, most of it the wait for the serve's second round.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Not before its minute | step 1: `handled` is 03:01Z, so the next minute of `*/15` is 03:15Z. A round at 03:14Z prints no id, and the home holds no run | passed |
| At its minute | step 1: a round at 03:15Z prints one id, `20261207-120124-889b`, and the home holds that run | passed |
| The block's inputs | step 1: the record has `inputs: {"label":"bug","team":"platform"}`, the block's `label` and the default `team`, and the brief "Look for bug tickets of the platform team." | passed |
| Hands-off | step 1: the record has `handsOff: true`. Step 2 shows what it does: the member of `alone` (`hands_off: true`) asks the person, and its log reads "-- asker -> person, nobody is available". The run stays running and never waits | passed |
| No hands_off, no inputs | step 2: `asker` has a block with neither. Its run has `inputs: {"label":"feature"}`, the default, and `handsOff: false`. `sous wait` exits 3 with "Which label?" and the status is waiting | passed |
| The record names the schedule | step 1: the record has `schedule: {"project":"<project>","workflow":"scout","minute":"2026-12-07T03:15:00.000Z"}`, with the project's real path. `sous status` prints "Started by the schedule of scout at 2026-12-07 12:15." as its second line, the minute in local time, and `status --json` has the same `schedule` | passed |
| The entry after the fire | step 1: `lastRun` is the run and `handled` is 03:15Z. The same round again prints no id | passed |
| In a running `sous serve`, at start | step 3: scout's `handled` moved back an hour under the lock, so 03:00Z has come and not been handled. `sous serve` starts and "scout fired after 0.2 s". The run's mark has minute 03:00Z, the inputs and `handsOff: true` | passed |
| In a running `sous serve`, on its timer | step 3: `digest` (hourly, a required input `day`, `on.inputs: { day: today }`, no `hands_off`) is turned on while serve runs, then its `handled` moved back an hour. "digest fired after 29.6 s, the bar is 35 s". Its mark has minute 03:00Z, `inputs: {"day":"today"}` and `handsOff: false`. Both runs end done. After the stop "nothing listens on port 52405" and "serve printed nothing on stderr" | passed |

The bar of 35 seconds is the round's 30 second gap after the end of the last round, plus the time a
round takes. The two runs measured 29.7 and 29.6 seconds.

`round-fire.test.ts` passed the 3 tests the script picks (the fired run's inputs, hands_off and mark,
`on.overseer`, and an input named `team`). `serve-round.test.ts` passed 8 of 8.

The script ran twice at 6ad0888b, and every step passed both times. The log is from the second run.

## Could the script fail

In a scratch copy of `dist`, one change at a time:

- `scheduleDeps` in `main.js` no longer sets `--hands-off` for `on.hands_off`: steps 1, 2 and 3
  failed, with "WANT handsOff: true" and "got: undefined".
- The script with `SERVE_BAR=1`, on the real `dist`: step 3 failed with "digest fired after 29.6 s,
  the bar is 1 s" and "WANT at most 1 s". The trap still stopped the server, and nothing listened
  on its port after.

The other steps passed each time. The copy was deleted, and the code was not changed.

## Coverage

- `scout`'s minute in step 3 is the last `*/15` minute before the round. When the round falls on
  the other side of a quarter hour from the move of `handled`, the script takes the minute of the
  run's `createdAt` instead, so the case does not depend on the second it runs.
- `on.overseer` is not in the gate's words. Only the test covers it.

The script ran again at 79188a23, after `pnpm build`, with stage 3's review fixes and stage 4's
first ticket in the tree. Every step passed. The log is from that run.
