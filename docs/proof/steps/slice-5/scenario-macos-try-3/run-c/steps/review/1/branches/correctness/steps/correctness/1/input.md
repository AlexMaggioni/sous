The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- Both review branches: save findings.md with the one line "No blockers." and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker "Add one more test of is_valid."


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per the plan and committed it on this branch as f90e43e.

Changes:
- jsonpointer.py: is_valid after resolve_pointer, with a docstring and doctests. Returns isinstance(pointer, str) and (pointer == '' or (starts with '/' and no '~' not followed by 0 or 1)). Uses a single regex search, no nested quantifiers. Never raises.
- tests.py: added is_valid to the import, and a new IsValidTests class before VerboseExceptionsTests. It covers valid pointers, invalid pointers (including trailing and mid-string '~'), and non-string input (None, 1, bytes, list) returning False.
- jsonpointer-stubs/__init__.pyi: added def is_valid(pointer: object) -> bool.

Ran:
- python3 -m unittest tests.IsValidTests -v: 3 tests OK.
- python3 tests.py: 107 tests OK (includes the module doctests).
- python3 -c "import jsonpointer; print(jsonpointer.is_valid(None))": prints False.
- sh .sous/scripts/tests.sh: runs python3 -m unittest, 107 tests OK.

Not run: mypy on the stub. The plan made it conditional on mypy being in requirements-dev.txt, and I did not check that.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/runs/20261212-191119-76d5/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/worktrees/20261212-191119-76d5-review-1-correctness/.sous/out/20261212-191119-76d5/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.