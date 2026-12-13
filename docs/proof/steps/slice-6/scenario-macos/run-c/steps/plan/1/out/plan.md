# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py defines module-level helpers (`set_pointer`, `resolve_pointer`, `pairwise`) before the classes, and `JsonPointer.__init__` already rejects `~` not followed by 0 or 1 via `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`. tests.py has one `unittest.TestCase` class per topic (e.g. `WrongInputTests`, `PairwiseTests`) and `load_tests` runs the doctests. No existing `is_valid` anywhere.

1. **Add `is_valid` to jsonpointer.py.**
   - File: `jsonpointer.py`. Place it after `resolve_pointer` and before `pairwise`, as a module-level function.
   - Behavior: return True if `pointer` is a `str` and is either `''` or starts with `/` and has no `~` that is not followed by `0` or `1`. Return False otherwise, including for non-str input.
   - Implementation: wrap the check in `try/except Exception` or check `isinstance(pointer, str)` first, so the function never raises. Reuse `JsonPointer._RE_INVALID_ESCAPE` for the escape check, so the rule stays in one place. Check the leading `/` separately.
   - Docstring with doctests: `is_valid('') -> True`, `is_valid('/foo/~0') -> True`, `is_valid('/a~1b') -> True`, `is_valid('foo') -> False`, `is_valid('/~2') -> False`, `is_valid('/~') -> False`, `is_valid(None) -> False`.
   - Test: `python -m doctest` on jsonpointer or `python tests.py` runs the new doctests through `load_tests`.

2. **Add a test class for is_valid in tests.py.**
   - File: `tests.py`. Add `class IsValidTests(unittest.TestCase)` after `PairwiseTests` (line ~356). Import `is_valid` in the existing `from jsonpointer import ...` line (line 17-18).
   - Cases: valid (`''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/~0'`, `'/~1'`, `'/a~1b/~0c'`, `'/~01'`); invalid (`'foo'`, `'//'` is valid so exclude it, `'/~'`, `'/~2'`, `'/a~'`, `'~0'`, `'/x~a'`); non-str inputs (`None`, `1`, `b'/foo'`, `[]`) return False without raising.
   - Test: `python tests.py IsValidTests -v` passes; then `python tests.py` full suite passes.

3. **Verify nothing else changed.**
   - Run `python tests.py` and confirm the whole suite is green, with the existing count plus the new cases.
   - Check `git diff --stat` shows only `jsonpointer.py` and `tests.py` changed.
