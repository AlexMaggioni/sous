You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Entry 1, ship false. One blocker: Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False. Both reviews found no other blockers.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/runs/20261212-194459-23a5/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.eQgsPY/home/runs/20261212-194459-23a5/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.