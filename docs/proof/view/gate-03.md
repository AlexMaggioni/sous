# Gate 3: the thread

## The gate's words

"The thread shows avatars, "to" chips, the person's messages on the right, a gate command as one
line, and a failed handoff as one gray row. Hovering a message lights its arrow. Clicking an arrow
or a member filters the thread, and "Show all" clears the filter."

## Verdict

Passed.

## Cases

The check is `gate-03-check.ts`. It opens mock E's runs in Chromium at 1440x900, served by
`sous serve` on a port of its own, and measures each case in light and in dark.

- Avatars. Each member's message carries its sender's avatar, and every "to" chip carries its
  receiver's avatar. No view test checks avatars in the thread, so the check does: "each member's
  message has its avatar, and each message its to chips". Passed.
- "To" chips. "Moved the CSV writer" goes to reviewer, "Two changes" to implementer, "export all
  invoices" to you, and the brief "Implement this ticket" to implementer. Proved by the same check.
  A message to several members renders once with a chip for each: `thread.test.tsx` "a message to
  several members renders once, with a chip for each". Passed.
- The person's messages on the right. `thread.test.tsx` "a person's message is mine: E's .msg.me,
  headed You to" checks the class. The check measures the place: "the person's messages sit on the
  right, the members' on the left". A person's row starts at least 24 px in from the list's left,
  and its bubble ends at the members' right edge, within 2 px. Members' rows start at the list's
  left, within 12 px. Passed.
- A gate command as one line. `thread.test.tsx` "a gate entry renders one gate line with its
  command, passed in its time, and toggles its output". The check's "a gate command is one line
  under its message" finds at least three gated messages on r-7k2m. Each has one gate line with
  `pnpm test` and "passed in Ns" or "failed", one line high (26 px, at most 32), below its
  message's text. Passed.
- A failed handoff as one gray row. `thread.test.tsx` "a failed handoff renders one gray row that
  says the work stayed, with a failed gate line". The check's "a failed handoff is one gray row"
  covers r-7k2m (implementer to reviewer) and r-1c5f (verifier to done). Exactly one row says "did
  not go through", with class `line failed`, no avatar, no chips, and one gate line that says
  failed. Its text color equals the setup line's gray, rgb(98, 95, 93) in light, against
  rgb(44, 42, 40) for a message. Its background is clear. Passed.
- Hovering a message lights its arrow. `run-page.test.ts` "the run page filters, folds and posts"
  finds `button.elabel.hl[data-route="implementer>reviewer"]` on hover. `thread.test.tsx`
  "hovering a message lights its route, and leaving it lights nothing". The check's "hovering a
  message lights its arrow, and leaving lights nothing" hovers "Two changes" and finds the
  reviewer-to-implementer arrow lit, then nothing lit once the mouse leaves. Passed.
- Clicking an arrow filters the thread. `run-page.test.ts` clicks the implementer-to-reviewer
  label, then the arrow's `.hit` path, and finds the filter each time. `thread.test.tsx`
  "?from=implementer&to=reviewer keeps only that route's entries, and Show all clears it in place".
  `team-graph.test.tsx` "a click on a route's arrow, its .hit path, calls onSelect with from and
  to". Passed.
- Clicking a member filters the thread. The view's `run-page.test.tsx` "clicking the reviewer node
  opens its card at /runs/r-7k2m/reviewer and filters the same thread by reviewer". The check's
  "clicking a member's node or its name filters the thread, and Show all clears it" clicks the
  reviewer node and the implementer name in a message. Each shows "Only what X sent or got" with
  fewer rows, each row naming X. Passed.
- "Show all" clears the filter. `run-page.test.ts` and `thread.test.tsx` for a route filter. The
  check for a member filter by click, and in "Show all clears a member filter given in the
  address" for `?member=reviewer`, which leaves the address with no query. Passed.

`entry-text.test.tsx` checks the text of briefs, drafts and setup notes in the thread. It passed,
11 tests.

## Rerun

```
bash docs/proof/view/gate-03.sh
```

It writes its log to `docs/proof/view/gate-03/run.log`.

## Last run's output

```
== cli test/browser/run-page.test.ts (hover lights the arrow, an arrow click filters, Show all)
   ok
== view test/thread.test.tsx (chips, .msg.me, gate line, failed row, route filter, hover)
   ok
== view test/entry-text.test.tsx (briefs, drafts and setup notes)
   ok
== view test/run-page.test.tsx (a member click filters the thread)
   ok
== view test/team-graph.test.tsx (a lit route, a click on a node or an arrow selects it)
   ok
== gate-03-check.ts (each case measured in Chromium, light and dark)
   ok
== gate 3: passed
```

The check's own count was 14 tests, 14 passed. The run ran beside gates 2 and 4.

## Screenshots

- The thread: [light](gate-03/thread-light.png), [dark](gate-03/thread-dark.png)
- The gate line: [light](gate-03/gate-line-light.png), [dark](gate-03/gate-line-dark.png)
- The failed handoff on r-7k2m: [light](gate-03/failed-r-7k2m-light.png), [dark](gate-03/failed-r-7k2m-dark.png)
- The failed handoff on r-1c5f: [light](gate-03/failed-r-1c5f-light.png), [dark](gate-03/failed-r-1c5f-dark.png)
- A hover lights the arrow: [light](gate-03/hover-light.png), [dark](gate-03/hover-dark.png)
- A member filter: [light](gate-03/member-filter-light.png), [dark](gate-03/member-filter-dark.png)
