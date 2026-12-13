The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The decide step: when your note says "This is entry 1", send the work back to implement, with ship false and exactly one blocker: "Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False." Send it back on entry 1 whatever the code holds, even when you think the blocker is already met, since this run checks that decide can send the work back. When your note says "This is entry 2" or a later entry, let the work through to wrap-up, with ship true and no blockers.
- The implement step: add the test test_decide_asked_for_this only when decide asks for it.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented plan steps 1, 2, 3 and 5 and committed them as 03b8811 on sous/20261212-194459-23a5.

Changes:
- jsonpointer.py: is_valid(pointer), placed after resolve_pointer. Non-str returns False. Otherwise re.fullmatch(r'|/(?:[^~]|~[01])*'). It never builds a JsonPointer, so it cannot raise. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool.
- tests.py: is_valid added to the import, and a new IsValidTests class after WrongInputTests with test_valid, test_invalid, test_non_string_returns_false and test_agrees_with_jsonpointer.

Ran: python3 -munittest (108 tests, OK). python3 -munittest tests.IsValidTests -v (4 tests, OK). python3 -c doctest.testmod(jsonpointer) (34 attempted, 0 failed). git diff --check (clean).

Plan step 4 (test_decide_asked_for_this) is not added yet. It applies only if decide asks for it.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/runs/20261212-194459-23a5/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/worktrees/20261212-194459-23a5-review-1-correctness/.sous/out/20261212-194459-23a5/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.