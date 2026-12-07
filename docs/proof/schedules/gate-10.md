# Gate 10: recovery resumes a killed worker's run, up to the bound

Verdict: passed, at commit 4e88a6db, and again at 578fbcbd and 6e158ed8.

> 10. The round resumes a run whose worker was killed, and stops trying at the bound.

The rules are the ones `DESIGN.md` gives under "Recovery (stage 4)": the round resumes a run that
an earlier round saw running and that it now finds interrupted, at most three times and a minute
apart, with a note in the run's thread each time. After the third, it adds the stop note once and
resumes no more. `sous resume` by hand still works, and a stopped run never resumes.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-10.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs, in a new temporary home per case
(`world.sh`). Each run is `sous run "Port the parser."`, and each of its turns holds on a file that
is never made, so the worker lives until the script kills it. The script kills the worker with a
real signal, `kill -KILL <pid>` unless the case says otherwise, and waits until the process is
gone. Each round is `sous _round --at <time>` on a fake clock that starts at the next whole minute,
so nothing waits for the clock. The script keeps the id of each run it started and of each worker
and fake it saw. At the end of each step, and in a trap on exit, it kills those processes and their
process groups. It kills a process only when its command line is the built cli's `_worker` or a
fake of `test/fakes`, so a reused process id is never hit. Then it runs the tests that cover the
gate. It writes what each command ran and what came back to [gate-10/run.log](gate-10/run.log),
and exits non-zero when any step fails. It takes about 25 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The round sees the run | step 1: a round at 03:28Z prints no id, and `recovery.json` has `seen: ["20261206-222709-ea24"]` | passed |
| A killed worker's run resumes | step 1: `kill -KILL 33105`, the status is interrupted. The round at 03:29Z starts worker 33212, the status is running, turn 2 is "Continue the task.", and the last note is "The run's worker stopped, so sous resumed the run (1 of 3)." | passed |
| A minute apart | step 1: after `kill -KILL 33212`, a round at 03:29:30Z, 30 seconds after the last resume, leaves the run interrupted with worker 33212 and the note (1 of 3). The round at 03:30Z resumes it with the note (2 of 3) | passed |
| The third resume | step 1: `kill -KILL 33377`, then the round at 03:31Z starts worker 33453 with the note (3 of 3). `recovery.json` has `{"count":3,"last":"2026-12-07T03:31:00.000Z"}` | passed |
| It stops at the bound | step 1: `kill -KILL 33453`, then the round at 03:32Z starts no worker. The run stays interrupted with worker 33453, and the last note is "sous resumed this run 3 times after its worker stopped, and stops trying. Run sous resume 20261206-222709-ea24 to try again." It is there once, and `seen` is `[]` | passed |
| A later round adds nothing | step 1: rounds a minute, 10 minutes and an hour later leave the notes as they were, the status interrupted, worker 33453 in the record and 4 turns. The stop note is still there once | passed |
| `sous resume` by hand | step 1: `sous resume 20261206-222709-ea24` exits 0 with "Run 20261206-222709-ea24 goes on.", starts worker 33785, and turn 5 is "Continue the task." The count stays 3. The next round puts the run back in `seen` and adds no note | passed |
| A run `sous stop` ended | step 2: run 20261206-222715-27a9 is stopped while its worker runs, and run 20261206-222716-c70e is stopped after `kill -KILL 34168`. Both were in `seen`. Rounds 1, 2, 5 and 60 minutes later leave both stopped, with no note that says "resumed" and no third turn. `recovery.json` ends as `{"seen":[],"resumes":{}}` | passed |
| Other signals | step 3: after `kill -HUP 34607` run 20261206-222719-c079 is interrupted and resumes at the next round with the note (1 of 3). After `kill -TERM 34736` the worker writes run 20261206-222720-3945 as stopped, "The worker got SIGTERM, from sous stop or by hand.", and the round leaves it | passed |
| Nothing left running | step 4: none of the 20 worker and fake process ids the script saw runs | passed |

`round-recover.test.ts` passed 3 of 3. `recovery.test.ts` and `recovery-errors.test.ts` passed 18
of 18.

The script ran twice at 4e88a6db, and every step passed both times. It ran again at 578fbcbd,
after `pnpm build`, with the fix that lets a `sous stop` win over the round's resume (f58f815d and
59fcbdcc). Every step passed, and the log is from that run.
When the script was ended with SIGTERM or SIGHUP while a worker ran, the trap left no worker or fake
running.

## Could the script fail

In a scratch copy of `dist` and `test/fakes`, one change to `recovery.js` at a time:

- `count >= BOUND` became `count >= BOUND + 1`, so a fourth resume comes: step 1 failed after the
  fourth kill, with "WANT status: interrupted" and "got: running".
- `WAIT_MS` became 0: step 1 failed at the round 30 seconds after a resume, with "WANT status:
  interrupted" and "got: running".
- A stopped run counted as one to resume: step 2 failed, with "WANT run 20261206-222455-5dfb status:
  stopped" and "got: running". Step 3 failed too.

The test steps failed in each copy too, since a copy has no sources. Step 4 passed in each copy, so
the cleanup worked after the failures. The copies were deleted, and the code was not changed.

## Coverage

- A worker that gets SIGTERM or SIGINT writes its run as stopped, as `sous stop` makes it, so the
  round never resumes it. That is decision 10 of `docs/features/teams/DESIGN.md`. So a worker
  "killed" by `kill <pid>`, with the default signal, does not resume. A crash, SIGKILL or SIGHUP
  does.
- The case of a run that was interrupted before the first round on a home, or that died before a
  round saw it, is not in the gate's words. Only `recovery.test.ts` covers it.
