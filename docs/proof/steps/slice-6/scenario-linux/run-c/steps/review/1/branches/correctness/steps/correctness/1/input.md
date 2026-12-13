The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- Both review branches: save findings.md with the one line "No blockers." and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker "Add one more test of is_valid."


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per plan/plan.md and committed as 041d5da on sous/20261213-025538-0993.

Changes:
- jsonpointer.py: is_valid after unescape. Returns False for non-str input, True for '', otherwise requires a leading '/' and no invalid '~' escape, reusing JsonPointer._RE_INVALID_ESCAPE. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: Any) -> bool: ...`.
- tests.py: added is_valid to the import and a new IsValidTests class (valid, invalid, non-string, and consistency with JsonPointer).

Tests run:
- Before implementing, python3 -munittest tests.IsValidTests failed with ImportError, as expected.
- python3 -munittest: 108 tests, OK.
- python3 -m doctest jsonpointer.py: passes.
- The one-liner from the plan prints "False True False".
- .sous/scripts/tests.sh: OK. It runs python3 -m unittest, since the project has no npm test script.

Not run: mypy/pyright (not checked for the stub). The stub was checked by reading only.

Files you can read:
- plan/plan.md: /tmp/sous-qa6-scenario-linux.9WaKrN/home/runs/20261213-025538-0993/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /tmp/sous-qa6-scenario-linux.9WaKrN/home/worktrees/20261213-025538-0993-review-1-correctness/.sous/out/20261213-025538-0993/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.