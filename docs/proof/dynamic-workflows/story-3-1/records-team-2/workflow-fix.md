---
description: Fix truncate to cut at the last space, with a reviewer loop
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
Task: `truncate` in src/text.js can cut a word in half. Change it so it cuts at the last space before the limit (keep existing behaviour for the rest, e.g. any ellipsis handling and strings already within the limit). Add a test in test/text.test.js. `npm test` must pass.

The writer reads src/text.js and the existing tests, makes the fix and test, commits on the branch, then hands to the reviewer (the handoff runs npm test).
The reviewer reads the diff (git diff main...HEAD), checks the cut is at the last space at or before the limit, edge cases (no space in range, exact fit, trailing space) are sensible and tested, and nothing else regressed. If anything needs fixing, hand back to the writer with specifics. Only when it is right and npm test passes, hand to done with a short summary.
