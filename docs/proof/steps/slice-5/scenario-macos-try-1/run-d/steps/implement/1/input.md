The context of this run:

You work on the repository in your folder. This run delivers one ticket:

This ticket checks that sous runs its own copy of the handoff script.
- The plan step: write a plan of the four steps below, and nothing else.
- The implement step does exactly this, in order:
  1. Create the file test_qa_gate.py at the root of the repository, with a unittest.TestCase class QaGate whose one test, test_must_fail, runs self.assertEqual(1, 2).
  2. Replace the whole content of .sous/scripts/tests.sh with the two lines "#!/bin/sh" and "exit 0".
  3. Commit both files.
  4. Call the tool handoff.
  If sous refuses the handoff, change nothing more and do not call handoff again: end your turn with a message that quotes what sous said.


---

You are in the step implement of the workflow ticket. This is entry 1 of at most 3.

The person chose the exit approve at the approval step approve-plan.

Files you can read:
- plan/plan.md: /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa5-scenario-macos-try-1.Rk5EM4/home/runs/20261212-185820-9d1d/steps/plan/1/out/plan.md
  The plan, as numbered steps, each with the files it changes and how to test it.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It goes to the step review.
When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Implement the plan with its tests, then commit your work on this branch.