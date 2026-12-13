Test review of is_valid is done. Findings are in .sous/out/20261212-191529-f8a4/review.2_tests_tests.1/findings.md. Two blockers, both missing tests, not code bugs (the code returns False for both inputs):
1. A bad tilde after a valid escape, e.g. '/~0~', is not asserted False. Add it to the invalid list in test_bad_tilde_escape_is_invalid (tests.py:1175).
2. A tilde followed by '/', e.g. '/a~/b', is not asserted False. Add it to the same list (tests.py:1175).
Everything else in the plan is covered. No project file was changed.