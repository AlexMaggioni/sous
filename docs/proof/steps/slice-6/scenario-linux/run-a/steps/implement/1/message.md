Implemented is_valid(pointer) per the plan, committed as f15affa on sous/20261213-025538-65c6.

Changes:
- jsonpointer.py: is_valid() placed before JsonPointerException, with doctests. It returns False for non-strings and otherwise fullmatches _RE_VALID_POINTER. I used `|/(?:[^~]|~[01])*` rather than the plan's `(?:/(?:[^~]|~[01])*)*`, because the nested form backtracks exponentially on invalid input with many slashes. Both match the same language.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: object) -> bool: ...`.
- tests.py: IsValidTests (valid, invalid, non-string, and a 5000-slash timing case), plus is_valid added to the import.

I did NOT add test_decide_asked_for_this, because this is entry 1 and decide has not asked for it yet. If decide sends the blocker back, add that test to IsValidTests.

Tests run: `python3 -munittest tests.IsValidTests -v` (4 passed); `python3 -munittest` (108 passed); `python3 -m doctest jsonpointer.py` (passed); `sh .sous/scripts/tests.sh` (passed, git diff --check only, since the project has no npm test script); stub syntax check via ast.parse (passed).