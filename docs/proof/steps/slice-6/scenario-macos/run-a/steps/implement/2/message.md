Added test_decide_asked_for_this to IsValidTests in tests.py, as decide asked. It checks that is_valid('/a~') is False. Committed as 2380f3e.

Tests run: `python3 -m unittest` gives 108 tests, all OK. `python3 -m unittest tests.IsValidTests -v` gives 4 tests, all ok. `git diff --check` is clean.

is_valid itself is unchanged from 1d1bc6c.