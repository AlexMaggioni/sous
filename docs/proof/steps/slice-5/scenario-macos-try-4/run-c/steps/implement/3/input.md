You are in the step implement of the workflow ticket. This is entry 3 of at most 3.

The step decide handed off to this step with this message:

Ship is false. Blocker: Add one more test of is_valid. Verdict saved at .sous/out/20261212-191529-8369/decide.2/verdict.json. Per this run's check instruction for the decide step, I sent the work back whatever the findings said. I did not read the two findings files, so this decision does not rest on their content.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-8369/steps/decide/2/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-8369/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.