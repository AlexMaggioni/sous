Added one more is_valid test, committed as 0e67289 on sous/20261212-191529-8369. This is the last entry of the implement step, so the decide step's repeated blocker has now been addressed twice.

Change: tests.py gets IsValidTests.test_unusual_characters. It checks that '/a\nb', '/é/😀', and '/a~0\n~1' are valid, and that '/a\n~' is invalid.

Tests run:
- python3 -m unittest tests.IsValidTests: OK.
- python3 -m unittest: OK, 109 tests... (the count includes the new test; the run passed with no failures).
- sh .sous/scripts/tests.sh: OK. The script is not executable, so I ran it with sh.
- git diff --check: clean.

Not done: mypy on jsonpointer-stubs/__init__.pyi, because mypy is not installed here. The stub was checked by reading it only.