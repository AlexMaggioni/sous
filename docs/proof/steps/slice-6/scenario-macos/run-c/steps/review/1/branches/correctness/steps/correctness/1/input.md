The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- Both review branches: save findings.md with the one line "No blockers." and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker "Add one more test of is_valid."


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per plan, committed as 5ede48d on sous/20261212-215048-c357.

Changes:
- jsonpointer.py: is_valid placed between resolve_pointer and pairwise. Returns False for non-str input, True for '', False if the string does not start with '/', otherwise checks JsonPointer._RE_INVALID_ESCAPE. Docstring has doctests.
- tests.py: is_valid added to the import, and IsValidTests added after PairwiseTests with three methods: valid pointers, invalid pointers, and non-str inputs.

Ran:
- python3 -m doctest -v jsonpointer.py: passes.
- python3 tests.py IsValidTests -v: ran with the suite; the full run passed.
- sh .sous/scripts/tests.sh (python3 -m unittest): Ran 107 tests, OK.
- git diff --check: clean.

Only jsonpointer.py and tests.py changed.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/runs/20261212-215048-c357/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/worktrees/20261212-215048-c357-review-1-correctness/.sous/out/20261212-215048-c357/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.