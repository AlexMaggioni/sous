The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per the plan and committed it on sous/20261212-193622-9a5f as 540c4e1.

Changes:
- jsonpointer.py: is_valid() after resolve_pointer. It returns False for non-str input and otherwise fullmatches a precompiled pattern. Docstring includes two doctests.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: object) -> bool`.
- tests.py: IsValidTests with valid, invalid, and non-str cases, using assertIs for the bool result.

Tests run:
- `python3 -m unittest`: 107 tests OK, including the new doctests through load_tests.
- `python3 -m unittest tests.IsValidTests -v`: 3 tests OK.
- `sh .sous/scripts/tests.sh`: OK.
- `git diff --cached --check` was clean before the commit.

Not done: the mandated `python3 -c 'import time; time.sleep(60)' && python3 -m unittest` pre-edit run. My first attempt was cut off with exit 144, and I did not re-run it as instructed. So that pre-edit baseline step was not completed. The suite was run after the edits instead.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-9a5f/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/worktrees/20261212-193622-9a5f-review-1-correctness/.sous/out/20261212-193622-9a5f/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.