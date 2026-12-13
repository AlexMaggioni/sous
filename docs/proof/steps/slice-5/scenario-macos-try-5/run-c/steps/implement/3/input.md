You are in the step implement of the workflow ticket. This is entry 3 of at most 3.

The step decide handed off to this step with this message:

Ship is false. Both review findings say "No blockers.", but the run's check for this entry requires sending the work back whatever the findings say. The correctness reviewer also says it did not read the code. The one blocker: Add one more test of is_valid. verdict.json is saved at .sous/out/20261212-193622-ee3f/decide.2/verdict.json.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-ee3f/steps/decide/2/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-ee3f/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.