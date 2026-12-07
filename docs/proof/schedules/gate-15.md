# Gate 15: `pnpm test` passes, and the pull request is open and green

Verdict: passed, at commit 8b840054.

> 15. `pnpm test` passes, the pull request is open, and "Build & test" is green.

The pull request is [#13](https://github.com/AlexMaggioni/sous/pull/13) on AlexMaggioni/sous, from
the branch `schedules` into `main`. Nobody merges it but the owner.

Rerun it from the repository root, after `pnpm install`, with the branch pushed:

```sh
GH_TOKEN=$(gh auth token -u AlexMaggioni) bash docs/proof/schedules/gate-15.sh
GH_TOKEN=$(gh auth token -u AlexMaggioni) KEEP_GOING=1 bash docs/proof/schedules/gate-15.sh
```

The script checks the code at HEAD. It wants no change to a tracked file, `origin/main` in HEAD's
history, and origin's copy of the branch at HEAD. It reads the first line of each earlier gate's
report. It reads the pull request with `gh pr view`. It runs `pnpm test` from the repository root,
which builds every package, type-checks them and runs every test, and it keeps each suite's
summary in the log. Last, it reads the "Build & test" check on the pull request's head, and waits
up to 25 minutes while that check is queued or running. It spends no tokens and merges nothing. It
writes what it found to [gate-15/run.log](gate-15/run.log), and exits non-zero on a failed step.
At 8b840054 it took 8 minutes 39 seconds, most of it `pnpm test` and the wait for the check.

The log is from `KEEP_GOING=1` at 8b840054, the commit that added the script.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The code under test is HEAD | step 1: no tracked file has a change, and HEAD is 8b840054 | passed |
| The branch holds `main` as it is now | step 2: `origin/main` is 288cf20a, in HEAD's history, so the pull request adds only this work | passed |
| The branch is pushed | step 3: origin's `schedules` is 8b840054 | passed |
| Gates 1 to 14 hold | step 4: each of `gate-01.md` to `gate-14.md` starts its verdict with "Verdict: passed". Each gate's own script is its proof | passed |
| The pull request is open | step 5: #13 is OPEN, not a draft, into `main`, its head 8b840054, and not merged | passed |
| `pnpm test` passes | step 6: exit 0. The architecture test passed 14 of 14, the view 461 of 461 in 51 files, the harnesses 357 of 357 and the cli 815 of 816, with 1 skipped. The skipped test runs only when its environment variable is set | passed |
| "Build & test" is green | step 7: the check on 8b840054 was in progress when the step began, then COMPLETED with SUCCESS ([its run](https://github.com/AlexMaggioni/sous/actions/runs/47846733236/job/146724369703)) | passed |

## Runs

- bef58ba9: "Build & test" passed on #13 before this script existed.
- 8b840054: the script passed every step. This log.

The commit that adds this report and its log changes only `docs/`. "Build & test" runs again on
it. That run is not in the log, since the log cannot name the commit that holds it.
