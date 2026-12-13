---
description: Fix truncate to cut at the last space, with review loop
start: writer
team:
  writer:
    to:
      reviewer: { run: npm test }
  reviewer:
    fresh: true
    to:
      writer: {}
      done: {}
---
Fix `truncate` in src/text.js: it can cut a word in half. It must cut at the last space before the limit. Add a test for it in test/text.test.js.

The writer makes the fix and the test, then hands to the reviewer (npm test must pass for the handoff to go through). The reviewer reads the diff and checks the behavior, edge cases (no space before the limit, text already short enough) and the test. If anything needs fixing, hand back to the writer with exactly what to fix. Only when the fix is right and npm test passes, hand to done with a short summary.
