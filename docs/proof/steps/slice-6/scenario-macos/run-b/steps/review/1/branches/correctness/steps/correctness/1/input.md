The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) in jsonpointer.py and tests in tests.py, committed as f0f1116 on sous/20261212-215048-e41f.

What changed:
- jsonpointer.py: _VALID_POINTER_RE = re.compile(r'(?:/(?:[^~]|~[01])*)?') and is_valid(), which returns False for non-str input and otherwise returns fullmatch is not None. Docstring has doctests.
- tests.py: is_valid added to the jsonpointer import. New IsValidTests class with valid cases, invalid cases, non-string cases (False, no raise), and a cross-check against JsonPointer construction.

Tests run: python3 -m unittest tests.IsValidTests -v gives 4 tests, OK. python3 -m unittest gives 108 tests, OK (the count includes the doctests added by load_tests).

Deviation: the timed check (python3 -c 'import time; time.sleep(60)' && python3 -m unittest) ran first, before any edit, and was cut off with exit 137. Per the instruction I did not run it again. The full unittest run after the edit passed.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/runs/20261212-215048-e41f/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/worktrees/20261212-215048-e41f-review-1-correctness/.sous/out/20261212-215048-e41f/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.