You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Decision: ship false. This is entry 1 of decide, so the work goes back to implement with one blocker, as the run's check requires. Both reviews found no bugs in is_valid (commit 0e11415). The blocker is not a defect in the code. It exists so the run can confirm that decide can send work back.

Blocker: Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False.

verdict.json is saved at .sous/out/20261212-191529-f8a4/decide.1/verdict.json.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-f8a4/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-f8a4/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.