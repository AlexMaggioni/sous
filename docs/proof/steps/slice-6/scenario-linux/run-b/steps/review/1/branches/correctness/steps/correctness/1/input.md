The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented the plan and committed on sous/20261213-025538-7f43 as 2e6d2e4.

Changes:
- jsonpointer.py: added is_valid(pointer) after resolve_pointer, using the regex (?:/(?:[^~]|~[01])*)? with fullmatch. Non-str input returns False. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: added def is_valid(pointer: object) -> bool.
- tests.py: imported is_valid and added IsValidTests (valid, invalid, non-string input, and consistency with JsonPointer).

Tests run: `python3 -m unittest` -> 108 tests, OK (includes the new doctests and IsValidTests). I wrote the tests before the implementation.

Note on the required pre-edit step: my first call, `python3 -c 'import time; time.sleep(60)' && python3 -m unittest`, was cut off with exit 137 before it finished. I did not rerun it, as instructed. I made no file edits before that point, so the edits came after an interrupted pre-edit run, not after a completed one. The full test run after the edits passed.

Files you can read:
- plan/plan.md: /tmp/sous-qa6-scenario-linux.9WaKrN/home/runs/20261213-025538-7f43/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /tmp/sous-qa6-scenario-linux.9WaKrN/home/worktrees/20261213-025538-7f43-review-1-correctness/.sous/out/20261213-025538-7f43/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.