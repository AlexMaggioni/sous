# Gate 9: live changes

## The gate's words

A running run's page shows a new message, a status change or a typing line within two seconds,
with no reload.

## Verdict

Passed.

## Cases

Each change is written to the run's files the way a worker writes them (`test/helpers/live-fixture.ts`
and `store.ts updateRecord`), while the page of the running run r-3f9a is open in Chromium at
1440x900. The timer starts just before the write and stops when the change is visible.

| Case | Proved by | Result |
| --- | --- | --- |
| A new message shows in the thread | `live.test.ts`, light and dark; `gate-09-check.ts` "a new message" | passed, 1284 ms |
| A typing line shows on the member's node and in the thread's live line | `live.test.ts` (node only); `gate-09-check.ts` "a typing line" (node and thread) | passed, 782 ms |
| A newer typing line replaces the last one | `gate-09-check.ts` "a newer typing line" | passed, 1283 ms |
| A member's status changes from idle to working | `live.test.ts`; `gate-09-check.ts` | passed, 782 ms |
| A member's status changes from working to idle | `gate-09-check.ts` | passed, 1286 ms |
| A member's status changes to joined, on its node and in the meta line | `gate-09-check.ts` | passed, 781 ms |
| A member's status changes from joined back to idle | `gate-09-check.ts` | passed, 783 ms |
| The run's status changes from Running to Needs you, and back | `gate-09-check.ts` | passed, 1284 ms and 783 ms |
| No reload | `live.test.ts` sets `window.__sousStory` before the first change and checks it at the end; `gate-09-check.ts` checks its own window mark, zero main-frame navigations (history pushes included), zero document requests, and the same address | passed |

How `live.test.ts` times each change: `live.say`, `live.setStatus` and `live.typing` write the files
synchronously, and the next line waits for the change with `waitFor({ timeout: LIVE_MS })`, where
`LIVE_MS = 2000`. So the 2000 ms runs from the write to the screen. It does not record the number,
so `gate-09-check.ts` measures it and writes `gate-09/measures.json`.

The page polls the run each second (DESIGN.md decision 1). The times fall near 780 ms or 1280 ms
because Playwright checks the locator again every 500 ms after its first tries, so each number is
an upper bound on the real time.

The bar can fail: with `GATE09_BAR_MS=50`, all nine timing checks failed and the script exited 1.
The no-reload check still passed (`gate-09/bar-50.log`).

## Rerun

```
bash docs/proof/view/gate-09.sh
```

It runs `packages/cli/test/browser/live.test.ts` and `docs/proof/view/gate-09-check.ts`, each
through `test/with-temp-home.mjs`, on a fixture home of its own, with a server on port 0. It exits 1
when a check fails.

## Last lines of the run

```
  ✔ a new message shows within 2000 ms (1.417417ms)
  ✔ a typing line shows within 2000 ms (0.081ms)
  ✔ a newer typing line shows within 2000 ms (0.044375ms)
  ✔ a member's status: idle to working shows within 2000 ms (0.031792ms)
  ✔ a member's status: working to idle shows within 2000 ms (0.031958ms)
  ✔ a member's status: idle to joined shows within 2000 ms (0.023875ms)
  ✔ a member's status: joined to idle shows within 2000 ms (0.025ms)
  ✔ the run's status: running to needs you shows within 2000 ms (0.060958ms)
  ✔ the run's status: needs you to running shows within 2000 ms (0.078875ms)
  ✔ the page never reloaded or navigated (0.462792ms)
✔ gate 9: r-3f9a's page shows each change within the bar, with no reload (10249.700458ms)
ℹ tests 11
ℹ pass 11
ℹ fail 0
gate 9: passed
```

The full output is in [gate-09/run.log](gate-09/run.log). Both runs of `live.test.ts` passed, light
in 7385 ms and dark in 7206 ms.

## Evidence

- [gate-09/measures.json](gate-09/measures.json): each case's time, the bar, the navigations and the
  document requests (both empty), and the window mark.
- [gate-09/typing-line.png](gate-09/typing-line.png): the typing line on the implementer's node and in
  the thread.
- [gate-09/joined.png](gate-09/joined.png): the reviewer joined, and "Waits for you to leave the
  session" in the meta line.
- [gate-09/run-status.png](gate-09/run-status.png): the run's status changed to Needs you.
- [gate-09/bar-50.log](gate-09/bar-50.log): the run with a bar it cannot meet.
