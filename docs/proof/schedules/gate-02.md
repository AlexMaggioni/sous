# Gate 2: route commands, started runs and helpers

Verdict: passed, at commit 800971a4, and again at 6e158ed8.

> 2. A route command that calls `sous` is not limited. A run that a limited member started with
>    `sous run` has members and route commands that are not refused under the starter's name. A
>    helper with no line takes its starter's.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-02.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake programs in new temporary homes
(`world.sh`), then the test files through `test/with-temp-home.mjs`. It writes what each command
ran and what came back to [gate-02/run.log](gate-02/run.log), and exits non-zero when any step
fails, or when a test file runs no test.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| A route command that calls `sous` is not limited | gate-02.sh step 1: member `quiet` has `sous: false`, and its route to done runs `bash route.sh`, which calls `sous status` and `sous log` on its run. The member's own turn is refused `sous status` (exit 2), so the line holds in this run. The route command sees `SOUS_MEMBER` unset and `SOUS_RUN_ID` set, both calls exit 0 with an empty stderr, and the handoff goes through. The thread has one refusal note, the turn's | passed |
| A run a limited member started with `sous run` is not refused under the starter's name | step 2: `scout` has `sous: [run]` and runs `sous run second` from its turn's shell (exit 0). Its own `sous status` is refused, so the line holds for the scout. The second run reaches done, so its worker, started under the scout's environment, was not refused. The second run's member sees `SOUS_MEMBER=worker` and its own run id, and calls `sous status` and `sous log` with exit 0. Its route command sees no `SOUS_MEMBER` and calls them with exit 0. No refusal note in the second run, and nothing in its folder names the scout. `sous-line-removal.test.ts`, "a run a limited member starts with sous run has no SOUS_MEMBER in its route command..." | passed |
| A route command never gets `SOUS_MEMBER`, even when its parent has it | `sous-line-removal.test.ts`, "runCommand gives its command no SOUS_MEMBER, even when its own process has one" | passed |
| A helper from a prompt takes the starter member's line | step 3: `lead` has `[log]` under top `false`, and starts the helper `reader` from a prompt. The helper's record has `["log"]` as its top line. reader's `sous status` exits 2 with `sous: The member reader may call sous log. sous status is not one of them.` and a note, and its `sous log` exits 0. `sous-line-helpers.test.ts`, the first test | passed |
| A helper from a workflow with no line takes the starter's line | step 4: the starter team's top line is `[status]` and lead has none. The helper's record has `["status"]`. reader's `sous status` exits 0, and `sous log` exits 2 with "may call sous status". `sous-line-helpers.test.ts`, the second test | passed |
| A starter with no line gives none | step 5: the helper's record has no line, and reader's `sous status` and `sous log` exit 0, with no note. `sous-line-helpers.test.ts`, the fifth test | passed |
| A helper whose workflow has a line keeps it | `sous-line-helpers.test.ts`, the third and fourth tests. The gate's words do not ask for this | passed |
| The implement-ticket guards, which a route command runs, refuse a member's shell | `example-workflows.test.ts`, "implement-ticket's lock-tests.sh and checks.sh refuse a member's shell..." | passed |

`sous-line-removal.test.ts` passed 3 of 3, `sous-line-helpers.test.ts` 5 of 5, and the
`example-workflows.test.ts` case 1 of 1.

## Could the script fail

I ran gate-02.sh against two scratch copies of `dist/`. With `limits.js` letting every listed line
pass, steps 2, 3 and 4 failed. With `runs.js` starting the worker on `process.env` instead of
`personEnv()`, step 2 failed: `sous wait` on the second run exited 1, since its worker was refused
under the scout's name. The copies were deleted, and the code was not changed.

## Coverage

- No test has a route command that calls `sous`. The tests check the route command's environment
  (no `SOUS_MEMBER`) and `runCommand` in a marked process. A change that made the check key on
  `SOUS_RUN_ID`, which route commands keep, would pass every test and fail only gate-02.sh step 1.
- `command.ts`'s own removal of `SOUS_MEMBER` shows only in the `runCommand` unit test. A run cannot
  show it, since the worker has no marker already. `DESIGN.md` says so.
- In the tests, the started run's member has no line of its own, and the loop sets `SOUS_MEMBER`
  per turn. The test still fails when the worker keeps the marker, since the worker is then
  refused `_worker`, as the second scratch copy showed.
