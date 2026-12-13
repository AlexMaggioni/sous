Implemented is_valid(pointer) per plan/plan.md and committed as 041d5da on sous/20261213-025538-0993.

Changes:
- jsonpointer.py: is_valid after unescape. Returns False for non-str input, True for '', otherwise requires a leading '/' and no invalid '~' escape, reusing JsonPointer._RE_INVALID_ESCAPE. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: Any) -> bool: ...`.
- tests.py: added is_valid to the import and a new IsValidTests class (valid, invalid, non-string, and consistency with JsonPointer).

Tests run:
- Before implementing, python3 -munittest tests.IsValidTests failed with ImportError, as expected.
- python3 -munittest: 108 tests, OK.
- python3 -m doctest jsonpointer.py: passes.
- The one-liner from the plan prints "False True False".
- .sous/scripts/tests.sh: OK. It runs python3 -m unittest, since the project has no npm test script.

Not run: mypy/pyright (not checked for the stub). The stub was checked by reading only.