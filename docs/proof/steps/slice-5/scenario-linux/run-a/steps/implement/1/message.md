Implemented the plan and committed on sous/20261213-013247-a3b2 (commit 6b55431, "Add is_valid() to check JSON pointer syntax").

Changes:
- jsonpointer.py: is_valid(pointer), placed after resolve_pointer. Returns False for non-str, True for '', otherwise re.fullmatch of `/([^~]|~[01])*`. Docstring with doctests.
- tests.py: new IsValidTests class (valid cases, invalid cases, never-raises on None/int/bytes/list/dict/object, agreement with JsonPointer's escape validation), placed before DocExampleTests; is_valid added to the import line.

Tests run:
- Before implementing, `python3 -m unittest tests.IsValidTests` failed with an import error (expected).
- After implementing, `python3 -m unittest` ran 108 tests, OK.
- `sh .sous/scripts/tests.sh` ran the same suite, OK.
- `git diff --check` clean.

I did not add test_decide_asked_for_this. This is entry 1, so I am waiting for decide to ask for it; if decide sends it back, add it to IsValidTests and check is_valid('/a~') is False.