# Plan: Fix the empty count

## Diagnosis
`count.js` line 3 reads `return items.length || undefined;`. The `||` treats `0` as falsy, so an empty list returns `undefined` instead of `0`. The file's own header comment says an empty list should count 0. No package.json exists, and `.sous/scripts/tests.sh` only runs `git diff --check`, so nothing tests this today.

## Steps

1. **Write the failing test first.** Create `count.test.js` with Node's built-in `node:test` and `node:assert`. Cases: `count([])` equals `0`; `count([1])` equals `1`; `count(["a", "b", "c"])` equals `3`. Run `node --test count.test.js` and confirm the empty-list case fails with `undefined` (the other cases pass).
   - Files: `count.test.js` (new).
   - Test: `node --test count.test.js` shows the empty-list case failing before step 2.

2. **Fix the return value.** In `count.js`, change line 3 to `return items.length;`. The `||` fallback is the only defect, so the fix removes it and changes nothing else.
   - Files: `count.js` (line 3).
   - Test: `node --test count.test.js` passes all three cases.

3. **Make the project test command run the tests.** Add a minimal `package.json` with `"scripts": { "test": "node --test" }` and no dependencies. This lets `.sous/scripts/tests.sh` pick `npm test` instead of falling back to `git diff --check`.
   - Files: `package.json` (new).
   - Test: `sh .sous/scripts/tests.sh` runs `npm test`, reports 3 passing tests, and exits 0.

## Choices made
- Used `node:test` so no dependency is added.
- The fix is `items.length`, not `items.length ?? 0`, because `length` is always a number for arrays.
- Did not touch `.sous/scripts/tests.sh`; the new `package.json` triggers its existing `npm test` branch.
