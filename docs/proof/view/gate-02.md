# Gate 2: the graph as base, the fold, the strip, still panels

## The gate's words

"A run page shows the graph as its base. The chat pane folds to a rail and opens again. Folded, a
strip on the graph shows what needs the person, with its action. No panel scrolls or moves the
page."

## Verdict

Passed.

## Cases

Every case runs in Chromium on the fixture home of mock E's runs, served by `sous serve` on a port
of its own, in light and in dark. The check is `gate-02-check.ts`.

- The graph is the run page's base. On r-7k2m, `#canvas-wrap` takes at least 60% of the run view's
  width and runs to the window's foot. The pane sits to its right, and each member's node sits
  inside the graph. Proved by the check's "the graph is the run page's base", and by the cli's
  `run-page.test.ts` "the run page filters, folds and posts", which finds every node. Passed.
- The pane folds to a rail. Fold the thread gives the rail ("Thread, folded"), and `#runview` gets
  `.pane-closed`. Proved by `run-page.test.ts` and by the view's `run-frame.test.tsx` "folding the
  pane adds .pane-closed, opening it removes it, and the page never scrolls". Passed.
- The rail opens the pane again. The rail's "Open the thread" brings the pane back and hides the
  strip. Proved by the check's "the rail's Open the thread opens the folded pane again" on r-3f9a,
  and by `run-frame.test.tsx`. The rail's needs button and message count also unfold it:
  `pane.test.tsx` "the rail's needs button unfolds the pane and focuses Fold the thread" and "the
  rail's message count unfolds the pane and focuses Fold the thread". Passed.
- Folded, the strip shows what needs the person, with its action. On r-7k2m the strip, inside the
  graph, reads "reviewer asks you" with Answer. A click on Answer opens the pane with the focus in
  "Your answer". On r-2b7e it names the writer with Review, and Review focuses "Note for writer".
  axe passes with the strip shown. Proved by the check's "folded, the strip on the graph shows what
  needs the person with its action", by `run-page.test.ts`, and by the view's `thread.test.tsx`
  "folded, the rail shows the message and needs counts, and the strip shows the reviewer's
  question with Answer". Passed.
- No panel scrolls or moves the page. For each panel the check records the window's scroll, the
  scroll of `#main` and `#canvas`, and the boxes of the top bar, the sidebar, `#main` and the run's
  title. It then opens the panel, waits 350 ms, and compares. It also checks that the document
  does not grow past the window. It does this at 1440x900, and at 1100x760, where the graph's
  canvas has room to scroll, so a panel that scrolled it would show. The panels are the reviewer's
  card, its Join menu, the done card, the person's card, a helper's card, a route filter, Show all,
  the fold, the strip's Answer, the rail's Open the thread, the @ list, a hint on hover, and the
  Discard dialog. Proved by the check's "no panel scrolls or moves the page at 1440x900" and "at
  1100x760". Passed.
- The stillness measure can fail. The check's first test scrolls the canvas by 40 px, then moves
  the sidebar by 5 px, and asserts that the measure rejects each. Passed.
- The repository's own stillness tests. `panels.test.ts` "the member card opens beside its node or
  as a sheet, and its Join menu copies and joins with no scroll". `phone.test.ts` checks the
  phone's tabs, sheet, drawer and menu at 375x812. Passed, 5 and 27 tests.

One allowance: at 1100x760, folding the pane widens the graph, and the browser lowers the canvas's
scrollLeft to the new largest scroll (21 to 0). The check allows exactly that clamp for the fold,
the strip's Answer and Open the thread, and nothing more. The page did not scroll the canvas.

## Rerun

```
bash docs/proof/view/gate-02.sh
```

It writes its log to `docs/proof/view/gate-02/run.log`.

## Last run's output

```
== cli test/browser/run-page.test.ts (the graph, the fold to the rail, the strip's Answer)
   ok
== cli test/browser/panels.test.ts (the card beside its node, the Join menu with no scroll)
   ok
== cli test/browser/phone.test.ts (the phone's tabs, sheet, drawer and menu leave the page still)
   ok
== view test/run-frame.test.tsx (the fold adds .pane-closed, the rail opens it, no scroll)
   ok
== view test/pane.test.tsx (the rail's needs button and count unfold the pane)
   ok
== view test/team-graph.test.tsx (the graph's nodes and routes)
   ok
== gate-02-check.ts (the graph as base, the rail, both strips, every panel still at two sizes)
   ok
== gate 2: passed
```

The check's own count was 11 tests, 11 passed. The run ran beside gates 3 and 4.

## Screenshots

- The graph as base: [light](gate-02/base-light.png), [dark](gate-02/base-dark.png)
- The rail: [light](gate-02/rail-light.png), [dark](gate-02/rail-dark.png)
- The strip with Answer: [light](gate-02/strip-question-light.png), [dark](gate-02/strip-question-dark.png)
- The strip with Review: [light](gate-02/strip-approval-light.png), [dark](gate-02/strip-approval-dark.png)
- Panels at 1440x900, light: [card](gate-02/card-1440x900-light.png),
  [Join menu](gate-02/join-menu-1440x900-light.png), [done card](gate-02/done-card-1440x900-light.png),
  [folded](gate-02/folded-1440x900-light.png), [@ list](gate-02/mention-1440x900-light.png),
  [Discard](gate-02/discard-1440x900-light.png)
- Panels at 1100x760, light: [card](gate-02/card-1100x760-light.png),
  [Join menu](gate-02/join-menu-1100x760-light.png), [done card](gate-02/done-card-1100x760-light.png),
  [folded](gate-02/folded-1100x760-light.png), [@ list](gate-02/mention-1100x760-light.png),
  [Discard](gate-02/discard-1100x760-light.png)
- The same in dark sit beside them, named `-dark.png`.

## Outside the gate

The first run found that at 1100x640 the reviewer's card opened beside its node but ran past the
window's foot, so its Join controls could not be reached, and a click on "Open with" timed out. The
page did not scroll, so the gate's words held. The spec's sizes are 1440 and 375. Shot from that
run: [outside-card-1100x640-light.png](gate-02/outside-card-1100x640-light.png).

Decision 171 fixed it: the card's positioner is `sticky`, and the card scrolls inside the
window's height. The story "on a short window the member card, its Open with arrow and the Join
menu stay inside the window" in `packages/cli/test/browser/panels.test.ts` failed before the fix,
with the card at y 427 to 715, and passes after it. Gate 5's rerun runs that file.
