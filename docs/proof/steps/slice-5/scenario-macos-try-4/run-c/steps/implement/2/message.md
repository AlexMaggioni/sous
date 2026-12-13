Added the requested test and committed it as 051e1d1 on sous/20261212-191529-8369.

Change: in tests.py, IsValidTests.test_invalid_pointers_raise_in_constructor now covers all eight invalid strings ('foo', '~0', '/~', '/~2', '/a~', '/a~x', '/~/', '/a/b~'). For each one it asserts is_valid returns False and JsonPointer raises JsonPointerException. Before this change, '~0', '/~', and '/a/b~' were not in that check.

Tests run:
- python3 -m unittest tests.IsValidTests: OK.
- python3 -m unittest: OK, 109 tests, no failures.
- sh .sous/scripts/tests.sh: OK. The script is not executable, so I ran it with sh.
- git diff --check: clean.

Not done: mypy on jsonpointer-stubs/__init__.pyi. mypy is not installed here, so the stub was checked by reading it only. I did not install it.