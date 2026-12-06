# Gate 13: the browser stories in pnpm test, and the live story

Verdict: passed, locally and in CI.

> 13. The browser stories run in `pnpm test` on a temporary HOME, with no credentials, locally and
> in CI. The live story on Haiku at low effort starts a run whose member asks, answers from the
> page, and sees the run go on.

Rerun it from the repository root, after `pnpm build`:

```sh
bash docs/proof/view/gate-13.sh              # checks the saved live log
SOUS_LIVE=1 bash docs/proof/view/gate-13.sh  # also runs live story 17 again, on your login
```

It exits non-zero when any check fails, and writes its output to `docs/proof/view/gate-13/run.log`.
Its own check is `docs/proof/view/gate-13-check.ts`.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The browser stories are part of `pnpm test` | The root `test` script ends with `pnpm -r test`. The cli's `test` script is `node ../../test/with-temp-home.mjs tsx --test "test/**/*.test.ts"`. gate-13.sh expands that glob with Node's `fs.globSync` from `packages/cli`: all 13 files of `test/browser/` are in it | passed |
| They run on a temporary HOME | `test/with-temp-home.mjs` sets HOME to `mkdtempSync(join(tmpdir(), "sous-test-home-"))`, and CLAUDE_CONFIG_DIR, CODEX_HOME and XDG_CONFIG_HOME inside it. `world()` in `test/helpers/world.ts` throws when HOME is not in the temp folder, so a story run outside the wrapper fails. gate-13-check.ts, "HOME is a new temp folder, not the real home", and "a browser story runs on the temp HOME, and its sous serve has that HOME": it reads the environment of the `sous serve` process that listens on the story's port (`lsof`, then `ps eww`) and finds the same temp HOME, then opens the page in Chromium | passed |
| With no credentials | The wrapper deletes CLAUDE_CODE_OAUTH_TOKEN and SOUS_LIVE. gate-13-check.ts, "no Claude token, and the login folders sit in the temp HOME with no credentials": no token in the test or in `sous serve`, and no credentials file in the temp Claude or Codex folder. The stories run on the fake programs (`world()` writes `claudePath` and `codexPath` to `test/fakes`). gate-13.sh runs the stories with CLAUDE_CODE_OAUTH_TOKEN and ANTHROPIC_API_KEY unset | passed |
| Locally: they run and pass | gate-13.sh runs `test/browser/*.test.ts` through the wrapper, as the cli's test script does: 303 tests, 302 pass, 0 fail, 1 skipped. The skip is screens.test.ts "E's screens shoot with its fonts", which runs only with SOUS_PROOF_DIR set (decision 108). The page's own shots run | passed, 57.7 s |
| In CI | `.github/workflows/ci.yml` runs `pnpm --filter @sous-run/cli exec playwright install --with-deps chromium` (line 23) before `pnpm test` (line 26), and names no secret or token. The run on pull request 11 is below | passed |
| The live story on Haiku at low effort | `docs/proof/view/gate-13/live-story-17.log`, the lead's run of story 17 at commit 59878ea8. The story's agent file and workflow set `model` and `effort` to Haiku and low, and `assertHaiku` asserts both on the run's record, and that every answer in the sessions claude kept came from a Haiku model: "1 sessions, 5 answers, all on claude-haiku-5-5" | passed |
| Its member asks | story 17 waits for exit code 3 and `COLOR?` in `sous wait`'s output | passed |
| The person answers from the page | story 17 opens `/runs/<id>` in Chromium, folds the thread, checks the strip reads "picker asks you ... COLOR? ... Answer", clicks it, types TEAL in "Your answer" and clicks "Send answer". The thread's third message is TEAL, from the person to the picker | passed |
| The run goes on | the picker's second turn has TEAL in its prompt, `sous wait` exits 0 with "PICKED TEAL", the page shows the result, the thread has four messages and the picker two turns | passed |

## A flake under load

The first run of gate-13.sh, while other verifiers ran browser stories on the same machine, failed
one subtest of `a11y.test.ts`, "focus is always visible", at "r-2b7e at phone":

```
AssertionError [ERR_ASSERTION]: On r-2b7e at phone, the focus does not show on these stops.
+   'button.node.end.person.asking "you" is outside the viewport'
ℹ tests 303
ℹ pass 300
ℹ fail 2
```

The whole output is in `docs/proof/view/gate-13/run-under-load.log`. `a11y.test.ts` then passed
alone twice (117 of 117 each time), and the second run of gate-13.sh passed every check, so it is
a flake under load, not a failure of the page. It can still fail a `pnpm test` on a busy machine.

## The run's last lines

From `docs/proof/view/gate-13/run.log`, commit 59878ea8:

```
ℹ sous serve pid 39949 on port 57249, HOME=/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-test-home-Tf5kqc
ok   gate-13-check.ts
ℹ tests 303
ℹ pass 302
ℹ fail 0
ℹ skipped 1
ok   packages/cli/test/browser/*.test.ts
## Live story 17
ok   the live story 17 log exists
ok   story 17 passed, and was the one test run
ok   every answer of the run came from Haiku
ok   the run ended with the page's answer
ok   the log ends with exit 0
gate 13: every check passed
```

The last lines of `docs/proof/view/gate-13/live-story-17.log`:

```
$ cd packages/cli && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE=1 ../../node_modules/.bin/tsx --test --test-name-pattern "story 17" test/live/stories.test.ts
# commit 59878ea8, 2026-12-06T05:20:17Z
▶ the stories on the real claude
  ✔ story 17: a workflow's member asks the person, who answers from the page, and the run goes on (17317.898666ms)
  ℹ run 20261206-002018-6d68: PICKED TEAL
  ℹ models: 1 sessions, 5 answers, all on claude-haiku-5-5; 2 tool calls, none to advisor
ℹ pass 1
ℹ fail 0
exit 0
```

gate-13-check.ts was also run once outside the wrapper, on the real HOME, to see that it can fail:
all three of its tests failed ("HOME is the real home").

## CI

The "Build & test" check of pull request 11 ran on commit 55a92df7 and passed in 9m1s:
https://github.com/AlexMaggioni/sous/actions/runs/47615652337/job/145975080660

Its log shows the browser stories ran on the runner's Chromium, with no secret:

```
##[group]Run pnpm --filter @sous-run/cli exec playwright install --with-deps chromium
packages/view test:       Tests  380 passed (380)
packages/harnesses test: ℹ pass 356
packages/cli test: ✔ every screen renders at both sizes in both themes (61793.526778ms)
packages/cli test: ✔ axe passes on every screen (138219.153755ms)
packages/cli test: ✔ focus is always visible (22652.394119ms)
packages/cli test: ✔ on a short window the member card, its Open with arrow and the Join menu stay inside the window (2817.750059ms)
packages/cli test: ℹ tests 560
packages/cli test: ℹ pass 559
packages/cli test: ℹ fail 0
packages/cli test: ℹ skipped 1
```

The skip is the same as locally: screens.test.ts "E's screens shoot with its fonts", which runs only
with SOUS_PROOF_DIR set (decision 108).
