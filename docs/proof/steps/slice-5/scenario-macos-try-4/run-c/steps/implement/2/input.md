You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Ship is false. Blocker: Add one more test of is_valid.

Basis: the correctness review found no blockers. The tests review found a gap in the constructor-consistency test in tests.py. It covers 5 of the plan's invalid strings and skips '~0', '/~', and '/a/b~'. Those three are still covered by is_valid's own test. The tests review also noted that jsonpointer-stubs/__init__.pyi was not checked with mypy. The decision is from the run's instructions for this step, not a blocker I verified in the code.

Verdict saved at .sous/out/20261212-191529-8369/decide.1/verdict.json.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-8369/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.hvGopP/home/runs/20261212-191529-8369/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.