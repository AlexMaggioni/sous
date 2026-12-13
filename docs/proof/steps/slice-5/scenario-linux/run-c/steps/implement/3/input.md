You are in the step implement of the workflow ticket. This is entry 3 of at most 3.

The step decide handed off to this step with this message:

Blocker: Add one more test of is_valid. (ship false; both reviews reported no blockers, but the run's check requires sending the work back.)

Files you can read:
- decide/verdict.json: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013248-282d/steps/decide/2/out/verdict.json
  Your decision.
- plan/plan.md: /tmp/sous-qa5-scenario-linux.OFuTcd/home/runs/20261213-013248-282d/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.