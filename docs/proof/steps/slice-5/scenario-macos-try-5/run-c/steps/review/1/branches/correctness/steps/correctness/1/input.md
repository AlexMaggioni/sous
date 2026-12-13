The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- Both review branches: save findings.md with the one line "No blockers." and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker "Add one more test of is_valid."


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per plan/plan.md and committed as 3dcc930 on sous/20261212-193622-ee3f.

Changes:
- jsonpointer.py: is_valid after unescape. Returns False for non-str, True for "", requires a leading "/", and rejects any "~" not followed by 0 or 1 (including a trailing "~") by reusing JsonPointer._RE_INVALID_ESCAPE. It cannot raise. Docstring has four doctests.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool.
- tests.py: is_valid added to the import line, and new IsValidTests class with 4 tests (valid pointers, invalid pointers, non-str inputs returning False, agreement with JsonPointer's parser on escape cases).

Tests run:
- python3 -m unittest: 108 tests, OK (before the commit, with the new tests in place).
- python3 -m doctest jsonpointer.py: OK.
- python3 -m unittest -v tests.IsValidTests: 4 tests, OK.
- sh .sous/scripts/tests.sh: OK (no package.json, so it runs unittest).
- git diff --check: clean.

Note: tests.py has no __main__ block, so `python3 tests.py` runs nothing. Use `python3 -m unittest`.

Assumption: "is a string" means isinstance(pointer, str), so non-str input returns False.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-ee3f/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/worktrees/20261212-193622-ee3f-review-1-correctness/.sous/out/20261212-193622-ee3f/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.