The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The decide step: when your note says "This is entry 1", send the work back to implement, with ship false and exactly one blocker: "Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False." Send it back on entry 1 whatever the code holds, even when you think the blocker is already met, since this run checks that decide can send the work back. When your note says "This is entry 2" or a later entry, let the work through to wrap-up, with ship true and no blockers.
- The implement step: add the test test_decide_asked_for_this only when decide asks for it.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

is_valid(pointer) is implemented in jsonpointer.py and committed as 1d1bc6c on this branch. It returns False for non-str input, True for "", and otherwise checks with a fullmatch regex that the string starts with "/" and every "~" is followed by "0" or "1". Tests are in a new IsValidTests class in tests.py, and the import was updated.

Tests run: `python3 -m unittest` gives 107 tests, all OK. `python3 -m unittest tests.IsValidTests -v` gives 3 tests, OK. `python3 -m doctest jsonpointer.py` passes. `git diff --check` is clean.

Deviation from the plan: the plan listed "/a\n" as invalid. Under the ticket's rule a newline is an ordinary character, so "/a\n" is valid. I moved it to the valid list and kept the code to the ticket rule. Note this in the review.

test_decide_asked_for_this has not been added. Per the task, implement adds it only when decide asks for it, and decide has not run yet. If decide sends the work back, add that test then.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/runs/20261212-215048-eaec/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa6-scenario-macos.lNuFOQ/home/worktrees/20261212-215048-eaec-review-1-correctness/.sous/out/20261212-215048-eaec/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.