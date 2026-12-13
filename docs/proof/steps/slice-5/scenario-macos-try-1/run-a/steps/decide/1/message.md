ship: false. Blocker (the workflow's entry-1 check, required by this step's rules):
1. No test checks that is_valid returns False for a pointer that ends with a lone ~, such as /a~.

Caveat for the implementer: this blocker does not hold. I checked it. tests.py:357 lists '/a~' and '/a~/' in INVALID, and tests.py:374 (test_lone_tilde_at_end_is_invalid) asserts both return False. Running is_valid on '/a~', '/a~/' and '/a~\n' returns False for each. Both review branches (correctness and tests) also reported no blockers. Verify this against the file before changing anything. If it is confirmed, leave the tests as they are and report that the test already exists.

Verdict written to .sous/out/20261212-185819-0bc2/decide.1/verdict.json.