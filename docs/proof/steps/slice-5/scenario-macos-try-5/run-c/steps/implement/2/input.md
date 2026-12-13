You are in the step implement of the workflow ticket. This is entry 2 of at most 3.

The step decide handed off to this step with this message:

Not shipping (ship: false). Verdict saved at .sous/out/20261212-193622-ee3f/decide.1/verdict.json.

Blocker, as the run requires: Add one more test of is_valid.

Also fix these from the test review (review/tests/findings.md):
- tests.py:354-356: the skipUnless(hasattr(sys, 'get_int_max_str_digits')) decorator sits on IsValidTests, not PairwiseTests (line 385). Move it back above PairwiseTests. IsValidTests must not skip.
- Missing tests to consider: "/a~0~" is False (trailing ~ after a valid escape); "/a~/b" is False; "/a~01" is True (only the character after ~ is checked); a str subclass that is valid returns True.
- The stub signature in jsonpointer-stubs/__init__.pyi:24 (is_valid(pointer: object) -> bool) has no test or mypy check.

Correctness review: no blockers.

Files you can read:
- decide/verdict.json: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-ee3f/steps/decide/1/out/verdict.json
  Your decision.
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos.EEuSj9/home/runs/20261212-193622-ee3f/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.