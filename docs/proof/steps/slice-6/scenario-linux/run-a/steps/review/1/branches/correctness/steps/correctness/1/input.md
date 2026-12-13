The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The decide step: when your note says "This is entry 1", send the work back to implement, with ship false and exactly one blocker: "Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False." Send it back on entry 1 whatever the code holds, even when you think the blocker is already met, since this run checks that decide can send the work back. When your note says "This is entry 2" or a later entry, let the work through to wrap-up, with ship true and no blockers.
- The implement step: add the test test_decide_asked_for_this only when decide asks for it.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per the plan, committed as f15affa on sous/20261213-025538-65c6.

Changes:
- jsonpointer.py: is_valid() placed before JsonPointerException, with doctests. It returns False for non-strings and otherwise fullmatches _RE_VALID_POINTER. I used `|/(?:[^~]|~[01])*` rather than the plan's `(?:/(?:[^~]|~[01])*)*`, because the nested form backtracks exponentially on invalid input with many slashes. Both match the same language.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: object) -> bool: ...`.
- tests.py: IsValidTests (valid, invalid, non-string, and a 5000-slash timing case), plus is_valid added to the import.

I did NOT add test_decide_asked_for_this, because this is entry 1 and decide has not asked for it yet. If decide sends the blocker back, add that test to IsValidTests.

Tests run: `python3 -munittest tests.IsValidTests -v` (4 passed); `python3 -munittest` (108 passed); `python3 -m doctest jsonpointer.py` (passed); `sh .sous/scripts/tests.sh` (passed, git diff --check only, since the project has no npm test script); stub syntax check via ast.parse (passed).

Files you can read:
- plan/plan.md: /tmp/sous-qa6-scenario-linux.9WaKrN/home/runs/20261213-025538-65c6/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /tmp/sous-qa6-scenario-linux.9WaKrN/home/worktrees/20261213-025538-65c6-review-1-correctness/.sous/out/20261213-025538-65c6/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.