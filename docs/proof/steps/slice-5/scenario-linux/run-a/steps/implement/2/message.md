Added test_decide_asked_for_this to IsValidTests in tests.py, as decide asked: it checks is_valid('/a~') is False. Committed as f715879.

Tests run: `python3 -m unittest` runs 109 tests, OK. `sh .sous/scripts/tests.sh` passes. `git diff --check` is clean.

Nothing else changed from the previous entry; jsonpointer.py is as committed in 6b55431.