# Gate 7: the owner's triager

Verdict: passed, at commit 6ad0888b, and again at 79188a23 and 6e158ed8.

> 7. The owner's example holds. An hourly triager starts two bugfix runs and ends. At the next hour
>    the bugfix runs still go, and the triager fires. A round is skipped only while the last
>    triager runs or waits, and the skip is recorded with its reason.

The skip and its reasons are the ones `DESIGN.md` gives under "The round": a last run that is
running, waiting or interrupted skips the minute, and done, failed and stopped do not.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-07.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs, in a new temporary home per case
(`world.sh`), in Tokyo time, which has whole hours. Each hour is a round on the fake clock, `sous
_round --at <time>`, worked out from the `handled` that `sous schedule on` wrote. The workflow
`triager` is hourly with `hands_off: true`. Its member's turn at hour 1 runs `sous run bugfix` twice
from its shell, the way the owner's triager starts its fixes, and hands to done. The bugfix member
holds until the script writes a release file, so both bugfix runs keep running through every later
hour. The triager's later turns hold, fail or finish, one per hour, so each status of its last run
meets a round. Then the script runs `round-skip.test.ts`. It writes what each command ran and what
came back to [gate-07/run.log](gate-07/run.log), and exits non-zero when any step fails. It takes
about 17 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| An hourly triager starts two bugfix runs and ends | step 1, hour 1: the round fires the triager, `20261207-120204-4159`, with `handsOff: true`. "the triager's shell started 20261207-120205-aff8 and 20261207-120205-967a", both of workflow `bugfix` with no schedule mark. The triager ends done while both bugfix runs are running. The entry's `lastRun` is the triager, "not a bugfix run" | passed |
| At the next hour the bugfix runs still go, and the triager fires | step 1, hour 2: the round prints a new triager, `20261207-120205-f980`. "bugfix ... at hour 2: running running", and "skips after hour 2: []" | passed |
| Skipped while the last triager runs | step 1, hour 3: the triager of hour 2 still runs. The round prints no id. The skip is `["2026-12-07T06:00:00.000Z","Its last run 20261207-120205-f980 is running."]`, and its `at` is the round's own time. `sous schedule` shows "Skipped 2026-12-07 15:00: Its last run 20261207-120205-f980 is running.", and `--json` has the same `lastSkip` | passed |
| Skipped while the last triager waits | step 2: `asker` (hourly, no `hands_off`) fires at hour 1 and waits, `sous wait` exits 3. Hour 2 prints no id, with the skip `["2026-12-07T05:00:00.000Z","Its last run 20261207-120210-a58d is waiting for you."]`. After `sous tell` the run ends done, and hour 3 fires, with the skips still the one of hour 2 | passed |
| Only then: a stopped last run | step 1, hour 4: after `sous stop`, the triager of hour 2 is stopped and the round fires `20261207-120207-15c9` | passed |
| Only then: a failed last run | step 1, hour 5: that triager failed, "API Error: 500 The model is overloaded.", with `sous wait` exit 1. The round fires `20261207-120208-265f` | passed |
| Only then: a done last run | step 1, hour 6: that triager is done, and the round fires `20261207-120208-e092`. The skips are still only the one of hour 3, `["2026-12-07T06:00:00.000Z"]` | passed |
| Only then: running bugfix runs | step 1, hours 2, 4, 5 and 6: both bugfix runs were running at each, and each fired. Released at the end, both end done with "Fixed." | passed |

`round-skip.test.ts` passed 2 of 2.

The script ran twice at 6ad0888b, and every step passed both times. The log is from the second run.

## Could the script fail

In a scratch copy of `dist/schedules.js`, one change at a time:

- `busyWords` never finds a run running or waiting: steps 1 and 2 failed. Hour 3 fired
  `20261207-120410-e663` where the script wants no id, and the asker's hour 2 fired too.
- `busyWords` also counts a done run as busy: steps 1 and 2 failed, with "WANT one id from the
  round, got: " at the first hour after a done run.

The other steps passed each time. The copy was deleted, and the code was not changed.

## Coverage

- An interrupted last run also skips. The plan's skip rule names it beside running and waiting,
  since recovery resumes such a run, so this script does not count it against "only while the
  last triager runs or waits". A run is interrupted when its worker dies, and the script kills no
  worker. `round.test.ts` covers it with a running record whose process is gone.
- The bugfix runs start from the triager's shell with `sous run`, as a member does. The fakes run
  the command from the rules file, so no model decides to start them.

The script ran again at 79188a23, after `pnpm build`, with stage 3's review fixes and stage 4's
first ticket in the tree. Every step passed. The log is from that run.
