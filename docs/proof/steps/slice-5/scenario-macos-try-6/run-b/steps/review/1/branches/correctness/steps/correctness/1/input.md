The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step correctness of the parallel step review. This is entry 1.

The step implement handed off to this step with this message:

Implemented is_valid(pointer) per plan.md and committed as 917b6f8 on sous/20261212-194051-3457.

Changes:
- jsonpointer.py: is_valid after resolve_pointer. Non-str input returns False. Otherwise it uses a precompiled regex `(/([^~]|~[01])*)?` with fullmatch. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: `def is_valid(pointer: Any) -> bool: ...`
- tests.py: is_valid added to the import. New IsValidTests class with valid cases, invalid cases, non-str inputs (None, int, bytes, list, dict, JsonPointer), and a check that agrees with JsonPointer's parser.

Tests run:
- `python3 -m unittest tests.IsValidTests -v`: 4 tests, OK.
- `python3 -m unittest`: 108 tests, OK.
- Stub parses with ast.

The required pre-change `python3 -c 'import time; time.sleep(60)' && python3 -m unittest` call was run before any edit, but it was cut off (exit 137). I did not rerun it, as instructed. The full suite was run after the edits and passes.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/runs/20261212-194051-3457/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/worktrees/20261212-194051-3457-review-1-correctness/.sous/out/20261212-194051-3457/review.1_correctness_correctness.1:
- findings.md: Each blocker with its file and line, or "No blockers."

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.

The task of this step follows.

Review the last commits for bugs against the plan. Change no file.