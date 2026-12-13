Decision: ship false. This is entry 1 of decide, so the work goes back to implement with one blocker, as the run's check requires. Both reviews found no bugs in is_valid (commit 0e11415). The blocker is not a defect in the code. It exists so the run can confirm that decide can send work back.

Blocker: Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False.

verdict.json is saved at .sous/out/20261212-191529-f8a4/decide.1/verdict.json.