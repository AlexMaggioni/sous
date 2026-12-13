The context of this run:

You work on the repository in your folder. This run delivers one ticket:

Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.

How some steps of this run work, as a check of the workflow:
- The implement step: before you change any file, run the shell command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers.


---

You are in the step decide of the workflow ticket. This is entry 1.

The parallel step review ended. Each branch said:

The branch correctness worked on the git branch sous/20261212-194051-3457-review-1-correctness in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/worktrees/20261212-194051-3457-review-1-correctness. It said:

Correctness review of commit 917b6f8 (is_valid): no blockers. Findings are in .sous/out/20261212-194051-3457/review.1_correctness_correctness.1/findings.md. The regex is correct for the spec, non-str input returns False, and the full suite passes (108 tests). Edge cases agree with the JsonPointer parser. No project files were changed.

The branch tests worked on the git branch sous/20261212-194051-3457-review-1-tests in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/worktrees/20261212-194051-3457-review-1-tests. It said:

Test review of commit 917b6f8 (is_valid) is done. Findings are saved in .sous/out/20261212-194051-3457/review.1_tests_tests.1/findings.md. No project file was changed.

No blockers. Gaps, each with its location in tests.py:
1. Valid escape at the end of a pointer is untested (tests.py:1073-1076, VALID). Add `/a~0` and `/a~1`. The pattern's boundary is not checked.
2. Adjacent escapes are partly untested (same lines). Add `/~00`, which is a `~0` escape then a literal `0`.
3. A bad `~` after a valid escape is untested (tests.py:1077-1079, INVALID). Add `/a~0~` and `/a~1~2`.
4. "Never raises" is checked only for a fixed list of non-str values (tests.py:1091-1095). A str subclass is not covered.
5. The stub line in jsonpointer-stubs/__init__.pyi has no test. The plan's ast.parse check does not verify the signature.

Gaps 1 and 3 are the ones to add before shipping. The rest of the plan's behaviors are covered: valid and invalid cases, non-str inputs, agreement with JsonPointer, and doctests.

Files you can read:
- review/correctness/findings.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/runs/20261212-194051-3457/steps/review/1/branches/correctness/steps/correctness/1/out/findings.md
  Each blocker with its file and line, or "No blockers."
- review/tests/findings.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/runs/20261212-194051-3457/steps/review/1/branches/tests/steps/tests/1/out/findings.md
  Each missing test, or "No blockers."

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.oTwZhU/home/worktrees/20261212-194051-3457/.sous/out/20261212-194051-3457/decide.1:
- verdict.json: Your decision.
  It must match this JSON Schema:
  {
    "type": "object",
    "required": [
      "ship",
      "blockers"
    ],
    "properties": {
      "ship": {
        "type": "boolean"
      },
      "blockers": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  }

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message and one of these exits in `to`:
- implement: A finding is a blocker. Your message lists each one.
- wrap-up: No finding is a blocker.

The task of this step follows.

Read both findings files and decide whether the change can ship.