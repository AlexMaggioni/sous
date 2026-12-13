Review of the tests for is_valid (commit 1d1bc6c). Findings are in .sous/out/20261212-215048-eaec/review.1_tests_tests.1/findings.md. No project file was changed.

Blockers (both are rule behaviors the code gets right but no test pins):
1. tests.py:707-711 (test_invalid_pointers): no case where a valid escape is followed by a bad "~", such as "/a~0~". The code returns False.
2. tests.py:707-711 (test_invalid_pointers): no case with two "~" in a row, such as "/a~~0". The code returns False.

Not blockers: "/a\n" is valid per the ticket rule (the plan said invalid; the deviation is noted). test_decide_asked_for_this is not a plan behavior, and "/a~" is already covered. All other plan behaviors have tests.