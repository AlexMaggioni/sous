# Gate 15: the tests pass, and the pull request is open with its check green

Verdict: passed.

> 15. `pnpm test` passes. The branch is pushed, a pull request is open on `AlexMaggioni/sous`, and
> the "Build & test" check is green. It is not merged.

Rerun it from the repository root, on the branch, with gh logged in as AlexMaggioni:

```sh
bash docs/proof/view/gate-15.sh
```

It runs `pnpm test`, then asks GitHub about the branch's pull request. It exits non-zero when any
check fails, and writes `docs/proof/view/gate-15/run.log`, the full test output in
`gate-15/pnpm-test.log`, and what GitHub answered in `gate-15/pr.json`.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| `pnpm test` passes | gate-15.sh runs it on commit 55a92df7 and checks its exit code: exit 0, the architecture test 14 of 14, view 380 of 380 in 42 files, harnesses 356 of 356, cli 559 of 560 with 0 failed and 1 skipped. The skip is screens.test.ts "E's screens shoot with its fonts", which runs only with SOUS_PROOF_DIR set (decision 108) | passed |
| The branch is pushed | `origin/view-page` is the commit the tests ran on | passed |
| A pull request is open on `AlexMaggioni/sous` | https://github.com/AlexMaggioni/sous/pull/11, state OPEN, from `view-page` into `main`, its head the same commit | passed |
| It is not merged | `mergedAt` is empty in `gate-15/pr.json` | passed |
| "Build & test" is green | the check on the pull request's head is COMPLETED with SUCCESS, in 9m1s: https://github.com/AlexMaggioni/sous/actions/runs/47615652337/job/145975080660. Gate 13's report quotes its log | passed |

## The commit after this report

This report and gate 13's CI section were committed after the run above, so the pull request's
head moved past 55a92df7. That commit changes only files in `docs/proof/view/`. Its own "Build &
test" run is on the pull request's checks tab, and rerunning gate-15.sh on the branch checks it the
same way.

## The run

`gate-15/run.log`, whole. The hint in the middle is what gh prints on stderr after `gh pr view`.

```
# gate 15, branch view-page, commit 55a92df7, 2026-12-06T06:09:12Z
## pnpm test
     ℹ pass 14
     ℹ fail 0
     packages/view test:       Tests  380 passed (380)
     packages/harnesses test: ℹ pass 356
     packages/harnesses test: ℹ fail 0
     packages/cli test: ℹ pass 559
     packages/cli test: ℹ fail 0
ok   pnpm test exits 0 (full log in docs/proof/view/gate-15/pnpm-test.log)
## The branch is pushed
ok   origin/view-page is this commit
## The pull request
hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:
    gh event listen --resource https://github.com/AlexMaggioni/sous/pull/11 --event com.github.pull_request.review.submitted.v1,com.github.pull_request.state.changed.v1
  - It prints the first event as a JSON line on stdout and exits; run it again to wait for the next one.
  - Add `--timeout` to stop waiting after a while, for example `--timeout 30m`; it then exits with status 8.
  - Events carry no details; read the pull request to see what changed.
  - It misses changes made before it starts, so read the pull request once it is running.
  - See `gh event listen --help` for other event types.
  - Event subscriptions are in preview and may not be enabled for your account.
     https://github.com/AlexMaggioni/sous/pull/11
ok   the pull request is open
ok   it is not merged
ok   it asks to merge view-page into main
ok   its head is this commit
## The Build & test check
     COMPLETED SUCCESS https://github.com/AlexMaggioni/sous/actions/runs/47615652337/job/145975080660
ok   Build & test completed with success on this commit
gate 15: every check passed
```
