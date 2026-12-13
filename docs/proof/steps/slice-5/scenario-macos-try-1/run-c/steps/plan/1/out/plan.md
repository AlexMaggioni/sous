# Plan: add `is_valid(pointer)` to jsonpointer.py

Context from the code:
- `jsonpointer.py` has module-level functions (`set_pointer`, `resolve_pointer`, `pairwise`) and the `JsonPointer` class. `JsonPointer.__init__` raises on bad escapes via `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`.
- `tests.py` has unittest classes (`SpecificationTests`, `WrongInputTests`, ...) and `from jsonpointer import ...` on lines 19-20. Tests run via `python tests.py` or the `load_tests` hook.

## Steps

1. **Add `is_valid` to `jsonpointer.py`.** Place it after `resolve_pointer` (around line 100, before `pairwise`), with a docstring and doctest examples.
   - Logic: if `pointer` is not a `str`, return False. Return True if `pointer == ''`. Otherwise return True only if `pointer.startswith('/')` and every `~` is followed by `0` or `1`. Use a regex: `re.fullmatch(r'(?:[^~]|~[01])*', pointer)` on the part after the leading `/`, or the whole string with the leading `/` required first. Wrap nothing in try/except needed, since the regex path cannot raise for a str input.
   - Files changed: `jsonpointer.py` only.
   - Test: `python -m doctest -v jsonpointer.py` passes; `python -c "import jsonpointer as j; print(j.is_valid(None), j.is_valid(3))"` prints `False False`.

2. **Add a test class `IsValidTests` in `tests.py`.** Insert before `class PairwiseTests` (line 356) or before `def load_tests` at line 1160. Add `is_valid` to the existing `from jsonpointer import ...` line.
   - Cases: `''` is True; `'/'` True; `'/foo'` True; `'/a~0b/c~1d'` True; `'/a~'` False; `'/a~2'` False; `'~0'` False (no leading slash); `'foo'` False; `'/a~'` with trailing tilde False; `'/~01'` True; non-str inputs (`None`, `1`, `b'/'`) return False; a long input with many valid escapes returns True.
   - Also assert `is_valid` never raises: wrap calls over the list of odd inputs and assert no exception.
   - Files changed: `tests.py` only.
   - Test: `python tests.py IsValidTests -v` runs all new cases and passes; the full `python tests.py` still passes.

3. **Check the whole suite.** Run `python -m unittest tests` (or `python tests.py`) and `make` target if present, to confirm nothing else changed behavior.
   - Files changed: none.
   - Test: exit code 0.

Assumptions:
- "Starts with /" for a non-empty string means the first character is `/`.
- A non-string argument returns False rather than raising, to satisfy "never raises".
- No change to `JsonPointer` or the public behavior of other functions.
- The new function is not exported elsewhere (no `__all__` in the module), so it is reachable as `jsonpointer.is_valid`.
