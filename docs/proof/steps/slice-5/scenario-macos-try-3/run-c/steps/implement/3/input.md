You are in the step implement of the workflow ticket. This is entry 3 of at most 3.

The step decide handed off to this step with this message:

Ship is false. Blocker: Add one more test of is_valid.

Detail from the tests review (tests.py:1071-1090): no test covers an invalid "~" directly before a valid escape. is_valid('/~~0') must return False. A check that only looks for some "~0" or "~1" in the string would accept it. Suggested test: self.assertIs(is_valid('/~~0'), False), in test_invalid_pointers or next to the trailing-tilde test.

The correctness review found no blockers. Everything else in the plan has a test.

Verdict written to .sous/out/20261212-191119-76d5/decide.2/verdict.json.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/runs/20261212-191119-76d5/steps/decide/2/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.8YQMYt/home/runs/20261212-191119-76d5/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.