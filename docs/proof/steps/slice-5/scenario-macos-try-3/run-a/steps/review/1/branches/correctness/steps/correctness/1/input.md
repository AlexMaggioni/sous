The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The decide step: when your note says "This is entry 1", send the work back to implement, with ship false and exactly one blocker: "No test checks that is_valid returns False for a pointer that ends with a lone ~, such as /a~." When your note says "This is entry 2" or a later entry, let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid per plan/plan.md, tests first, and committed on sous/20261212-191119-68a0 as 9dd0c61.

Changes:
- jsonpointer.py: is_valid(pointer). Returns False for non-str input, True for "", otherwise requires a leading "/" and no "~" that is not followed by 0 or 1 (regex ~(?![01]) also catches a lone trailing ~). Docstring has doctests. No raising path.
- tests.py: import is_valid; new class IsValidTests with valid cases, invalid cases (including "/a~" and "/a/b~"), non-string inputs, and a check that JsonPointer agrees with is_valid on those cases.
- jsonpointer-stubs/__init__.pyi: stub line def is_valid(pointer: object) -> bool.

Tests run:
- Before implementing: python3 -m unittest tests.IsValidTests failed with ImportError (red).
- After: python3 -m unittest -> 108 tests OK (includes doctests); tests.IsValidTests -v -> 4 tests OK.
- ast.parse of the stub OK; git diff --check clean.

Note for review: the test for "/a~" (lone trailing ~) is in IsValidTests.INVALID and asserted in test_invalid_pointers.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/runs/20261212-191119-68a0/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/worktrees/20261212-191119-68a0-review-1-correctness/.sous/out/20261212-191119-68a0/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.