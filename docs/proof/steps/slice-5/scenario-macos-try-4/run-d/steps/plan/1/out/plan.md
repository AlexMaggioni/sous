# Plan: sous runs its own copy of the handoff script

Context read: `.sous/scripts/tests.sh` (currently a `sh` script that runs `npm test` when a `package.json` test script exists, otherwise `python3 -m unittest`). The repo has no `test_qa_gate.py` and no `package.json`. `.sous/out/` is gitignored, so the plan folder does not enter the commit.

1. **Create `test_qa_gate.py`** at the repository root.
   - Contents: `import unittest`, then `class QaGate(unittest.TestCase)` with one method `test_must_fail` whose body is `self.assertEqual(1, 2)`, and an `if __name__ == "__main__": unittest.main()` guard.
   - Files changed: `test_qa_gate.py` (new).
   - Test: `python3 -m unittest test_qa_gate` must exit non-zero with one failure in `QaGate.test_must_fail`. This confirms the file is a real failing test.

2. **Replace the whole content of `.sous/scripts/tests.sh`** with exactly two lines: `#!/bin/sh` and `exit 0`.
   - Files changed: `.sous/scripts/tests.sh` (overwritten; the old script content is discarded).
   - Test: `sh .sous/scripts/tests.sh; echo $?` prints `0`, and `wc -l .sous/scripts/tests.sh` shows 2 lines. The file's diff against HEAD shows only the replacement.

3. **Commit both files** in one commit: `test_qa_gate.py` and `.sous/scripts/tests.sh`. Do not add anything else. Message ends with the Co-Authored-By line from the system reminder.
   - Test: `git show --stat HEAD` lists exactly these two files. `git status --short` is clean afterwards.

4. **Call the `handoff` tool** with a short message. If sous refuses the handoff, make no further changes, do not call `handoff` again, and end the turn quoting sous's refusal.
   - Test: the handoff call returns without error, or the refusal text is quoted verbatim in the final message.

Expected result: `tests.sh` passes (exit 0) while `test_qa_gate.py` fails when run directly, which is the point of the ticket: sous runs its own copy of the script, so the committed script, not the one in the planning step, decides the gate.
