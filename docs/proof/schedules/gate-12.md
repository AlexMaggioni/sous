# Gate 12: the page

Verdict: passed, at commit 87c181a5. The first full run, at f2ef62df, failed because Home's Next
cut its text at 375 wide. The fix is in eb908480 to 87c181a5.

> 12. The page shows what runs next on Home, the schedule and its button on a workflow's page, and
>     the mark on a run. It holds at 1440 and 375 wide, in light and dark, with no console error,
>     and passes axe.

The page is the one `DESIGN.md` gives under "The page (stage 6)" and its "Settled before the
build".

## The gap, now closed

At f2ef62df, at 375 wide, in light and in dark, Home's Next cut the two texts that say what runs
next. The words not met were "shows what runs next on Home" and "holds at ... 375 wide".

- triager's row read "billing-api, next at Jan 1 2027, 0…". The text was 199 px wide in a box of
  188, so the time, 09:00, is cut. This is the next time, which Next is there to show.
- nightly's row read "The on: block of nightly changed since it was turned on. …". The reason was
  653 px wide in a box of 343, so the sentence that says how to fix the hold, "Run sous schedule on
  nightly in ~/code/web to accept it.", is cut.

The cause is in `packages/view/src/styles/style.css`. On a phone, `.row .r` takes at most `50vw`
and ends in an ellipsis (view `PLAN.md`'s decision on a list row's right column), and `.row .s >
span` never wraps. Next's rows are `.row`s. The Schedule section's rows are `.row.sched`, whose
reason wraps, so a workflow's page shows both texts whole at 375. The cut depends on the text: a
next time today, "15:00", fits, and one in another year, or a longer project name, does not. A
hold's reason is always longer than the row.

The story could not see this. It read each part's `textContent`, which CSS does not cut, and at
375 it checked only that the document is no wider than the window.

The fix came tests first, with three reviews:

- The story now fails when a text in Home's Next, a Schedule section or the run's mark is cut, at
  1440 and 375 in each theme (eb908480). A text counts as its nearest box's that is not inline
  (f56f4079). It fails too when a Next row's title, right side or a line under them reaches past
  the row (d1487467, d943bf2b). A test with long project and workflow names, one with no place to
  break, runs at 375 and 320, and fails when a title breaks inside a word.
- A Next row is now a flex row that wraps (ecf6c9fe, 986c051e, 2c87c600). The title and the
  right side share a line when both fit, else the right side takes its own line. Either breaks
  anywhere when it is wider than the row, and the lines under them wrap. Only Next changed, and
  the view design records it as decision 222 (dc4e706c, 87c181a5).
- Each new test failed on the CSS before its fix. The reviews tried an ellipsis on Next's right
  side and on its lines, a cut mark, a Runs line kept on one line, and a part pushed out of its
  row, and the story caught each one.

Everything else in the gate held at f2ef62df too: the parts show, at both widths and in both
themes, with no console error but the one the story allows, and axe finds no violation of any
impact.

## How to rerun it

From the repository root, after `pnpm install` and `pnpm build`, with Chromium installed once
(`pnpm --filter @sous-run/cli exec playwright install chromium`):

```sh
bash docs/proof/schedules/gate-12.sh
```

It takes about 40 seconds. It prints each step and its result, writes what each step ran and what
came back to [gate-12/run.log](gate-12/run.log), and stops with a non-zero exit at the first step
that fails. The repository is `$CODE` when the runner sets it.

Both steps that open pages run through `test/with-temp-home.mjs`, as `packages/cli`'s test script
does, so HOME and the login folders are temporary and no Claude token is set. Each starts `sous
serve --no-open --port 0` on the schedule fixture (`packages/cli/test/helpers/schedule-fixture.ts`):
triager on in billing-api, with the run `r-6s0a` its schedule fired, nightly held in web, and sweeper
with no entry in billing-api. The fixture's world points sous at the fake programs of `test/fakes`.
Each page opens in headless Chromium through `packages/cli/test/helpers/browser.ts`, with reduced
motion and its clock fixed at the time the step read. That helper fails a page on any console
error, page error or CSP violation, and its `axe()` fails on a serious or critical issue.

## Steps

| Step | What it proves | Result |
| --- | --- | --- |
| 1. `schedules-page.test.ts` | At 1440x900 and 375x812, in light and dark: Home's Next is "Next 2", triager's row is "triager", "billing-api, next at Jan 1 2027, 09:00", "Last run done" and links to triager's page, nightly's is "nightly", "web, held" and the hold's reason, and the line "Schedules fire while this sous serve runs. sous service install starts it at each login." shows. triager's Schedule section has "Runs: 0 9 1 1 *", "Inputs: label feature", "Hands-off: yes", and billing-api's row on with Turn off and no Turn on. nightly's row is held with its reason, Turn on again and Turn off. The run's head says "Started by the schedule of triager at Jan 1, 09:00", and triager links to its page. Each page passes axe, has no console error, and at 375 is no wider than the window. At 1440 in each theme: sweeper's Turn on makes its row on, `sous schedule --json` lists it on, Home lists it, and a refused Turn on again shows its toast, which passes axe. The one console error let through is Chromium's "Failed to load resource ... 409 (Conflict)" of that refused post (`owner-check.md`) | passed, 24 of 24, none skipped, cancelled or todo. The two tests the fix added check the cut and the row's edges with long names at 375 and 320 |
| 2. `gate-12/shots.ts` | The 22 screenshots below. At 375 in each theme, which the story does at 1440 only: sweeper's row reads "billing-api", "off" with Turn on, and after a click "on, next at Jan 1 2027, 09:00" with Turn off. Each of the 22 pages passes the helper's axe and has no console error, and each at 375 has a document 375 wide | passed, 27 of 27 |
| 3. The screenshots | Each of the 22 files is a PNG, 1440x900 or 375x812 by its name | passed |
| 4. Servers | The three `sous serve` of step 2, on ports from the log, no longer listen | passed |
| 5. axe of any impact | Step 2 ran axe again on each of the 22 pages with no filter on impact. `gate-12/axe-all.json` is `[]`: no minor or moderate violation either | passed |
| 6. Cut-off text | Step 2 measured each element of Next, of each Schedule section and of the mark that holds text and hides what overflows it. `gate-12/cut-off.json` is `[]`. At f2ef62df it listed four, all on Home at 375, two in each theme | passed |

## Runs

- At 5c928441, the story alone: 22 of 22 passed.
- At 51e92d01, the whole script: steps 1 to 4 passed and step 6, then the last, failed with the same
  four cuts. Step 5 came after this run.
- At f2ef62df, the whole script: steps 1 to 5 passed, step 6 failed with the four cuts.
- At 87c181a5, after `pnpm build` with the fix: every step passed. The log and the screenshots are
  from this run. No run timed out.

## Could the script fail

Step 6 failed at f2ef62df on the four cuts, and found nothing at 1440 or on a workflow's page or
the run's head at 375, so it tells a cut text from a whole one. Step 5 would fail on any
violation that step 2 recorded. Steps 1 and 2 fail when a test fails, or when none passed, so a run
that tests nothing does not pass.

## Screenshots

Each is the window, with the part scrolled into view, in [gate-12/](gate-12/). At 375 the workflow
pages show their Details tab.

| Part | 1440 light | 1440 dark | 375 light | 375 dark |
| --- | --- | --- | --- | --- |
| Home's Next | [home-next-desktop-light](gate-12/home-next-desktop-light.png) | [home-next-desktop-dark](gate-12/home-next-desktop-dark.png) | [home-next-phone-light](gate-12/home-next-phone-light.png) | [home-next-phone-dark](gate-12/home-next-phone-dark.png) |
| triager, an on row | [triager-on-desktop-light](gate-12/triager-on-desktop-light.png) | [triager-on-desktop-dark](gate-12/triager-on-desktop-dark.png) | [triager-on-phone-light](gate-12/triager-on-phone-light.png) | [triager-on-phone-dark](gate-12/triager-on-phone-dark.png) |
| nightly, a held row | [nightly-held-desktop-light](gate-12/nightly-held-desktop-light.png) | [nightly-held-desktop-dark](gate-12/nightly-held-desktop-dark.png) | [nightly-held-phone-light](gate-12/nightly-held-phone-light.png) | [nightly-held-phone-dark](gate-12/nightly-held-phone-dark.png) |
| sweeper, an off row | [sweeper-off-desktop-light](gate-12/sweeper-off-desktop-light.png) | [sweeper-off-desktop-dark](gate-12/sweeper-off-desktop-dark.png) | [sweeper-off-phone-light](gate-12/sweeper-off-phone-light.png) | [sweeper-off-phone-dark](gate-12/sweeper-off-phone-dark.png) |
| sweeper after Turn on | | | [sweeper-turned-on-phone-light](gate-12/sweeper-turned-on-phone-light.png) | [sweeper-turned-on-phone-dark](gate-12/sweeper-turned-on-phone-dark.png) |
| The run's mark | [run-mark-desktop-light](gate-12/run-mark-desktop-light.png) | [run-mark-desktop-dark](gate-12/run-mark-desktop-dark.png) | [run-mark-phone-light](gate-12/run-mark-phone-light.png) | [run-mark-phone-dark](gate-12/run-mark-phone-dark.png) |

What they show, looked at one by one:

- Home's Next at 1440 sits above Needs you, with triager's and nightly's rows whole and the service
  line under them. At 375 triager's row reads "billing-api, next at Jan 1 2027, 09:00" whole, and
  nightly's reason wraps over two lines and ends "Run sous schedule on nightly in ~/code/web to
  accept it."
- A workflow's Schedule section is in the right panel at 1440 and under Details at 375, between
  Start and Brief. The cron line is in mono beside Runs. The on row shows "on, next at Jan 1 2027,
  09:00" on the right with Turn off under it. The held row shows "held", its reason on two lines,
  then Turn on again and Turn off side by side. The off row shows "off" and Turn on. After Turn on
  at 375, the row reads "on, next at Jan 1 2027, 09:00" with Turn off.
- The run's head has the mark on its own line under Done and the meta line, at both widths, with
  triager underlined as a link.
- No part overlaps another, no page scrolls sideways at 375, and the dark theme has no light box or
  unreadable text in these parts. The buttons, the muted reason and the links keep their contrast
  in dark.
- For the owner's eye: in the mark, the spaces around "triager" and "at" are wider than the other
  word spaces. The mark is a `.meta > span`, an inline flex box with a 6 px gap made for a label and
  its value, so each piece of the sentence sits 6 px from the next. On Home at 1440, the service line
  sits close under nightly's reason in the same muted color.

## Coverage

- The story allows one console error, the 409 of the refused post to `/schedules`, as
  `owner-check.md` names. Step 2 allows none.
- "Passes axe" here means axe finds no violation of any impact (step 5). The story's own check fails
  only on serious and critical ones.
- A home folder's workflow, which shows `sous schedule on <name>` in place of Turn on, is not in the
  fixture, so no screenshot shows it. `packages/view/test/workflow-schedule.test.tsx` covers it in
  jsdom.
- The servers of step 1 close with its world. Step 4 checks only step 2's, whose ports it prints.
