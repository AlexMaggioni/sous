You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

ship: false. Blocker (the workflow's entry-1 check, required by this step's rules):
1. No test checks that is_valid returns False for a pointer that ends with a lone ~, such as /a~.

Caveat for the implementer: this blocker does not hold. I checked it. tests.py:357 lists '/a~' and '/a~/' in INVALID, and tests.py:374 (test_lone_tilde_at_end_is_invalid) asserts both return False. Running is_valid on '/a~', '/a~/' and '/a~\n' returns False for each. Both review branches (correctness and tests) also reported no blockers. Verify this against the file before changing anything. If it is confirmed, leave the tests as they are and report that the test already exists.

Verdict written to .sous/out/20261212-185819-0bc2/decide.1/verdict.json.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos-try-1.Rk5EM4/home/runs/20261212-185819-0bc2/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos-try-1.Rk5EM4/home/runs/20261212-185819-0bc2/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.