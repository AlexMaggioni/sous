Added the one blocker test and committed it as fc53dfe on sous/20261212-185819-b996. The function in jsonpointer.py is unchanged from 30f1b9c.

Change: tests.py, IsValidTests.test_tilde_at_end_or_before_newline. It checks '/x~0' and '/x~1' are True, '/x~\n' is False, and '/x\n~0' is True.

What I ran:
- python3 -m unittest tests.IsValidTests -v: 5 tests, OK.
- python3 -m doctest jsonpointer.py: passes.
- python3 tests.py: 109 tests, OK.
- sh .sous/scripts/tests.sh: exit 0. The project has no npm test script, so this only runs git diff --check.
- git diff --check: clean.