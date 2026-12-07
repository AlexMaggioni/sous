# Gate 9: two rounds at once start one run

Verdict: passed, at commit 6ad0888b, and again at 79188a23 and 6e158ed8.

> 9. Two processes that run the round at once start one run.

The lock and the order of the work are the ones `DESIGN.md` gives under "The round": the round marks
the minute as handled under the lock on `schedule-state.json`, then starts the run outside it, and a
round that finds the minute handled starts nothing.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-09.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs, in a new temporary home
(`world.sh`), in Tokyo time, which has whole hours. The hourly workflow `scout` runs in a worktree,
the default place. The project's post-checkout hook logs a line and sleeps two seconds, so a run is
slow to start and another round reads the entry while it starts. The script starts two `sous _round
--at <time>` processes at once, each in its own shell, with the same time, five minutes after an
hour. At the next hour it starts three. It records when each process started and ended, its exit
code, its output and its stderr. Then it runs `round-race.test.ts`. It writes what each command
ran and what came back to [gate-09/run.log](gate-09/run.log), and exits non-zero when any step
fails. It takes about 28 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Two at once start one run | step 1: both exit 0 with nothing on stderr. "ids across the 2 processes: 1", run `20261207-120247-a90a` | passed |
| They ran at once | step 1: "the last start was 0.313 s before the first end", and "the processes that started nothing ended 2.254 s before the one that started the run", so the other one read the entry while the run was still starting | passed |
| The one run is the schedule's | step 1: its mark is minute 04:00Z of `scout`. The entry's `lastRun` is the run, `handled` is 04:00Z, and there is no skip, so the other process neither started a run nor recorded one | passed |
| One worktree | step 1: "worktree checkouts, from the hook: 1", and the run's place is `worktree` | passed |
| Three at once start one run | step 1, the next hour: "ids across the 3 processes: 1", run `20261207-120251-7013`. "the last start was 0.585 s before the first end", and the two that started nothing ended 2.100 s and 2.087 s before the one that did. One checkout, the mark 05:00Z, no skip | passed |
| One run per hour in all | step 1: "runs in the home: 20261207-120247-a90a 20261207-120251-7013" | passed |

`round-race.test.ts` passed 1 of 1.

The script ran twice at 6ad0888b, and every step passed both times. The check that the processes
which started nothing end first was added after the first run. The log is from the second run.

## Could the script fail

In a scratch copy of `dist/schedules.js`, the round's write under the lock no longer refuses a
minute that `handled` already holds. Step 1 failed at three processes, with "WANT ids across the 3
processes: 1" and "got: 2". With two processes it still started one run that time, since the
second process read the entry after the first had marked it. The three process round caught it.

The test step passed, since it runs the source, not `dist`. The copy was deleted, and the code was
not changed.

## Coverage

- Two `sous serve` processes are not started side by side. Each serve runs the same `round` as `sous
  _round`, and the processes here share nothing but the home, as two serves would.

The script ran again at 79188a23, after `pnpm build`, with stage 3's review fixes and stage 4's
first ticket in the tree. Every step passed. The log is from that run.
