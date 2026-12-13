You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Blocker (the only one): Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False. Both reviews found no other blockers.

Files you can read:
- decide/verdict.json: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013247-a3b2/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013247-a3b2/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.