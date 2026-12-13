The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- Both review branches: save findings.md with the one line "No blockers." and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker "Add one more test of is_valid."


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per plan.md and committed on this branch as dcd9e02.

Changes:
- jsonpointer.py: is_valid() plus module constant _RE_VALID_POINTER = (?:/(?:[^~]|~[01])*)?. It returns False for non-str input and otherwise uses fullmatch. It has three doctests.
- tests.py: is_valid added to the import. New IsValidTests class (valid list, invalid list, non-string inputs) placed before DocExampleTests. Tests use assertIs True/False.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: Any) -> bool.

Ran:
- python3 -m unittest tests.IsValidTests -v: 3 tests OK
- python3 -m doctest jsonpointer.py: OK
- sh .sous/scripts/tests.sh: 107 tests OK
- git diff --check: clean

Not done: the plan's ast.parse check on the .pyi; the stub edit is a one-line def that matches the neighboring style.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/runs/20261212-194500-a0ef/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/worktrees/20261212-194500-a0ef-review-1-correctness/.sous/out/20261212-194500-a0ef/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.