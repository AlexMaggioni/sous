You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Verdict: ship false. Both review findings files say "No blockers.", but this run's decide rule sends the work back to implement whatever the findings say. Note that neither reviewer read the code, so the "No blockers" results are not code reviews.

Blocker (the one this step records):
- Add one more test of is_valid.

Saved: .sous/out/20261212-185819-b996/decide.1/verdict.json with {"ship": false, "blockers": ["Add one more test of is_valid."]}.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos-try-1.Rk5EM4/home/runs/20261212-185819-b996/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos-try-1.Rk5EM4/home/runs/20261212-185819-b996/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.