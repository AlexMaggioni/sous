# Gate 11: the phone

## The gate's words

At 375 wide, Team and Thread are tabs, and nothing scrolls the page sideways.

## Verdict

Passed.

## Cases

Each case runs `sous serve` on the fixture home of mock E's data (`test/helpers/fixture-home.ts`),
in Chromium at 375x812, on a temporary HOME.

| Case | Proved by | Result |
| --- | --- | --- |
| A run at 375 shows Team and Thread as tabs, Team selected, Thread with its count and the needs dot; a run with no need shows no dot; one session shows Session and Thread | `phone.test.ts` "a run shows Team and Thread tabs", light and dark. `gate-11-check.ts` "the Thread tab of each run": every one of E's six runs has one tablist and a Thread tab | passed |
| The Thread tab shows the thread, at its foot, and hides the graph | `phone.test.ts` "the Thread tab shows the thread at its bottom" | passed |
| The strip, a card's See its messages and Message switch to the Thread tab | `phone.test.ts` "the strip opens the thread", "the card is a sheet and See its messages opens the thread", "Message opens the thread with the receiver set" | passed |
| A newly opened run starts on Team | `phone.test.ts` "a new run starts on Team" | passed |
| The tabs work from the keyboard | `a11y-keys.test.ts` "the phone tabs move with the arrow keys" (run by gate 12's script) | passed |
| The workflow page has Team and Details tabs at 375, and none at 1440 | `phone.test.ts` "the workflow page has Team and Details tabs" | passed |
| No tab, sheet, menu or drawer moves a scroll position | `phone.test.ts` "no panel moves the page on a phone" | passed |
| No screen of the spec scrolls sideways at 375, light and dark | `width.test.ts` "no screen scrolls sideways at 375": the 17 screens of `test/helpers/screens.ts`, 34 cases | passed |
| Nothing scrolls sideways on the Thread tab of each run, scrolled to its foot and to its top | `gate-11-check.ts` "the Thread tab of each run at 375", r-7k2m, r-3f9a, r-2b7e, r-8c1d, r-9d4c, r-1c5f, light and dark | passed |
| Nothing scrolls sideways under a route filter and under a member filter | `gate-11-check.ts` "the thread under a filter at 375" | passed |
| Nothing scrolls sideways with the @ list open, with every member picked as a chip, and with a 240-letter word and a long URL typed in the box | `gate-11-check.ts` "the box at 375" | passed |
| Nothing scrolls sideways with the sidebar drawer open, on a run and in Build | `gate-11-check.ts` "the sidebar drawer at 375" | passed |
| Nothing scrolls sideways with the Discard dialog open, or with the "Command copied" toast | `gate-11-check.ts` "the Discard dialog and the toast at 375" | passed |
| Nothing scrolls sideways on Start with each size picked, a team of three agents, and a workflow with its inputs | `gate-11-check.ts` "Start's three sizes at 375" | passed |
| Nothing scrolls sideways on the workflow page's Details tab | `gate-11-check.ts` "the workflow page's Details tab at 375" | passed |

`width.test.ts` checks the document, the body, `#main` and each `.scroll` element.
`gate-11-check.ts` checks more widely: the document, the body, and every element whose overflow-x
is auto or scroll. It also turns the mouse wheel sideways over the content and calls
`window.scrollTo(400, y)`, then checks that the window and `#main` are still at left 0. Both exempt
the graph's `#canvas`, which pans, and `pre` and `.out` blocks, which scroll inside themselves.

The check can fail. A copy of it that adds a 600 px wide block to the thread failed on every run
with `div.msgs 632/375`. That copy was deleted after the run.

## Screenshots

In [gate-11/](gate-11/), each in light and dark:

- the Thread tab of each run: [r-7k2m](gate-11/r-7k2m-thread-light.png), [r-3f9a](gate-11/r-3f9a-thread-light.png), [r-2b7e](gate-11/r-2b7e-thread-light.png), [r-8c1d](gate-11/r-8c1d-thread-light.png), [r-9d4c](gate-11/r-9d4c-thread-light.png), [r-1c5f](gate-11/r-1c5f-thread-dark.png)
- the filters: [route](gate-11/r-7k2m-route-filter-light.png), [member](gate-11/r-7k2m-member-filter-dark.png)
- the box: [the @ list](gate-11/r-3f9a-mention-light.png), [every member and a long word](gate-11/r-3f9a-box-full-light.png)
- [the drawer on a run](gate-11/drawer-runs-r-7k2m-light.png), [the drawer in Build](gate-11/drawer-workflows-dark.png)
- [the Discard dialog](gate-11/r-9d4c-discard-light.png), [the toast](gate-11/r-7k2m-toast-dark.png)
- Start: [one session](gate-11/start-one-session-light.png), [a team](gate-11/start-a-team-of-agents-light.png), [a workflow](gate-11/start-a-workflow-dark.png)
- [the workflow's Details tab](gate-11/workflow-details-light.png)

## Rerun

```
bash docs/proof/view/gate-11.sh
```

It runs `phone.test.ts` and `width.test.ts` in packages/cli, then `docs/proof/view/gate-11-check.ts`,
each through `test/with-temp-home.mjs`. Each starts its own `sous serve` on port 0 and stops it.
The script exits 1 when any of them fails. The whole output of the last run is in
[gate-11/run.log](gate-11/run.log).

## Last lines of the run

```
phone.test.ts:        tests 27, pass 27, fail 0
width.test.ts:        tests 35, pass 35, fail 0
gate-11-check.ts:
✔ Start's three sizes at 375 in dark (1835.933916ms)
✔ the workflow page's Details tab at 375 in dark (514.238875ms)
ℹ tests 40
ℹ pass 40
ℹ fail 0
ℹ duration_ms 19706.28875
gate 11: passed
exit 0
```
