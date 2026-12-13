Implemented is_valid(pointer) per plan/plan.md and committed as 3dcc930 on sous/20261212-193622-ee3f.

Changes:
- jsonpointer.py: is_valid after unescape. Returns False for non-str, True for "", requires a leading "/", and rejects any "~" not followed by 0 or 1 (including a trailing "~") by reusing JsonPointer._RE_INVALID_ESCAPE. It cannot raise. Docstring has four doctests.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool.
- tests.py: is_valid added to the import line, and new IsValidTests class with 4 tests (valid pointers, invalid pointers, non-str inputs returning False, agreement with JsonPointer's parser on escape cases).

Tests run:
- python3 -m unittest: 108 tests, OK (before the commit, with the new tests in place).
- python3 -m doctest jsonpointer.py: OK.
- python3 -m unittest -v tests.IsValidTests: 4 tests, OK.
- sh .sous/scripts/tests.sh: OK (no package.json, so it runs unittest).
- git diff --check: clean.

Note: tests.py has no __main__ block, so `python3 tests.py` runs nothing. Use `python3 -m unittest`.

Assumption: "is a string" means isinstance(pointer, str), so non-str input returns False.