The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The decide step: when your note says "This is entry 1", send the work back to implement, with ship false and exactly one blocker: "Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False." Send it back on entry 1 whatever the code holds, even when you think the blocker is already met, since this run checks that decide can send the work back. When your note says "This is entry 2" or a later entry, let the work through to wrap-up, with ship true and no blockers.
- The implement step: add the test test_decide_asked_for_this only when decide asks for it.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented the plan and committed on sous/20261213-013247-a3b2 (commit 6b55431, "Add is_valid() to check JSON pointer syntax").

Changes:
- jsonpointer.py: is_valid(pointer), placed after resolve_pointer. Returns False for non-str, True for '', otherwise re.fullmatch of `/([^~]|~[01])*`. Docstring with doctests.
- tests.py: new IsValidTests class (valid cases, invalid cases, never-raises on None/int/bytes/list/dict/object, agreement with JsonPointer's escape validation), placed before DocExampleTests; is_valid added to the import line.

Tests run:
- Before implementing, `python3 -m unittest tests.IsValidTests` failed with an import error (expected).
- After implementing, `python3 -m unittest` ran 108 tests, OK.
- `sh .sous/scripts/tests.sh` ran the same suite, OK.
- `git diff --check` clean.

I did not add test_decide_asked_for_this. This is entry 1, so I am waiting for decide to ask for it; if decide sends it back, add it to IsValidTests and check is_valid('/a~') is False.

Files you can read:
- plan/plan.md: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013247-a3b2/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /tmp/sous-qa5-scenario-linux.OFuTcd/home/worktrees/20261213-013247-a3b2-review-1-correctness/.sous/out/20261213-013247-a3b2/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.