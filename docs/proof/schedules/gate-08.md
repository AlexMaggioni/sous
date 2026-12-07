# Gate 8: missed rounds give one run

Verdict: passed, at commit 6ad0888b, and again at 79188a23 and 6e158ed8.

> 8. Three missed rounds give one run. Nothing from before the turn-on fires.

The round's minute is the one `DESIGN.md` gives under "The round": the last cron minute after
`handled`, up to the round's time. `sous schedule on` sets `handled` to the start of the minute of
the turn-on, under "Turning it on and off".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-08.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs, in a new temporary home per case
(`world.sh`), in Tokyo time, which has whole hours. Each round is `sous _round --at <time>` on a
fake clock. The script reads the real clock before and after each `sous schedule on`, and checks
that `handled` is the start of a minute between the two. The rounds' times are worked out from
that `handled`, so they follow the real turn-on. Then it runs the test that covers the gate. It
writes what each command ran and what came back to [gate-08/run.log](gate-08/run.log), and exits
non-zero when any step fails. It takes about 14 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Three missed rounds give one run | step 1: an hourly `scout`, turned on at 03:07Z. "the hours 2026-12-07T04:00:00.000Z, 2026-12-07T05:00:00.000Z and 2026-12-07T06:00:00.000Z go by with no round". A round at 06:20Z prints one id, whose minute is 06:00Z, the last of the three. The home holds that one run, `handled` is 06:00Z and there is no skip | passed |
| The missed hours never fire later | step 1: the same round again prints no id. The next hour, 07:00Z, fires one run for 07:00Z | passed |
| A whole missed day gives one run | step 1: a round at 2026-12-08T07:05Z, 24 hours on, prints one id, for 2026-12-08T07:00Z. The home holds three runs in all | passed |
| Nothing from before the turn-on fires | step 2: `scout` at `* * * * *`, so every minute before the turn-on matched. With `handled` 03:07Z, rounds at 2026-12-06T03:07Z, a day before, at 02:07Z, an hour before, and at 03:07:30Z, in the minute of the turn-on, each print no id. `handled` stays as the turn-on wrote it. A round at 03:08:10Z prints one id, for 03:08Z | passed |
| Nothing from before a new turn-on fires | step 3: `scout`, hourly, turned on and off. Its `since` and `handled` are moved back five hours by hand, to 22:07Z the day before, as if it was turned off then. A round now, while off, prints no id. Turned on again, `handled` is 03:07Z. A round at 03:07Z prints no id, though the hours from 23:00Z to 03:00Z went by since the old `handled`. The next hour, 04:00Z, fires one run for 04:00Z | passed |

`round-fire.test.ts` passed the 1 test the script picks, "a round after several cron minutes fires
once, for the last one, and the same minute never fires again".

The script ran twice at 6ad0888b with the check of `handled` against the real clock, and every step
passed both times. It had also passed twice before that check was added. The log is from the last
run.

## Could the script fail

In a scratch copy of `dist`, one change at a time:

- `latest` in `cron.js` gives the first matching minute after `handled`, not the last: step 1
  failed with "WANT run ...'s minute: "2026-12-07T06:00:00.000Z"" and "got:
  "2026-12-07T04:00:00.000Z"".
- `sous schedule on` writes `handled` two days before the turn-on: steps 1, 2 and 3 failed, each
  with "WANT handled the start of a minute between 2026-12-07T03:06:25.860Z and
  2026-12-07T03:06:26.196Z, got: 2026-12-05T03:06:00.000Z" or the same for its own times.

The other steps passed each time. The copy was deleted, and the code was not changed.

The check against the real clock was added for the second change. Without it, every round's time
came from `handled` alone, so a `handled` written too early moved the rounds with it. A change to
the round that reads two days back from `handled` passed the script. It changes nothing a round
does: the round's write under the lock refuses a minute at or before `handled`, so no earlier
minute can fire.

## Coverage

- The hours between 22:07Z and 03:07Z in step 3 are written into `schedule-state.json` by hand,
  since a real five hour wait does not fit the script.

The script ran again at 79188a23, after `pnpm build`, with stage 3's review fixes and stage 4's
first ticket in the tree. Every step passed. The log is from that run.
