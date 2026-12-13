The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) and committed on this branch as 996a576.

Changes:
- jsonpointer.py: is_valid placed after resolve_pointer. Returns False for non-str; otherwise re.fullmatch(r'(?:/(?:[^~]|~[01])*)?'). Docstring has doctests.
- tests.py: new class IsValidTests (valid, invalid strings, non-strings, consistency with JsonPointer), and is_valid added to the jsonpointer import.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool. Beyond the ticket, per plan step 2; drop it if a minimal diff is preferred.

Tests run:
- python3 -m unittest tests.IsValidTests -v: 4 tests OK.
- python3 -m unittest (full suite, 108 tests incl. doctests): OK, both before and after the stub edit.
- git diff --check: clean.
- ast.parse of the stub: OK.

Note: the required pre-change command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" was run once in the foreground before any edit. The call was cut off with exit 137 before it finished, so I did not rerun it, as the ticket says.

Files you can read:
- plan/plan.md: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013248-f4b8/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /tmp/sous-qa5-scenario-linux.OFuTcd/home/worktrees/20261213-013248-f4b8-review-1-correctness/.sous/out/20261213-013248-f4b8/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.