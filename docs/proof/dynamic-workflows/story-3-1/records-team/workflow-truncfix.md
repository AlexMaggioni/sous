---
description: Fix truncate to cut at a word boundary, with a reviewer who can send it back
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
Fix `truncate` in src/text.js: it can cut a word in half. It must cut at the last space before the limit. Add a test for it in test/text.test.js. Keep the change small and keep existing tests passing.

The writer makes the fix and the test, then hands to the reviewer (npm test must pass for the handoff to go through). The reviewer reads the diff and checks the behavior, edge cases (no space before the limit, text already short enough, the ellipsis/suffix handling the function already has) and that the test really covers the fix. If anything needs fixing, hand back to the writer with exactly what to fix. When it is right and npm test passes, hand to done with a short summary. Commit the work on the branch before handing to the reviewer.
