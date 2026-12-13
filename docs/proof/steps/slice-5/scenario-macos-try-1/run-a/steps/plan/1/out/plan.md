# Plan: add is_valid(pointer) to jsonpointer.py

## Context read
- `jsonpointer.py` has `JsonPointer._RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')`. It rejects a `~` not followed by 0 or 1, including a trailing `~`. `JsonPointer.__init__` raises on that and on a missing leading `/`.
- `tests.py` has unittest classes (`WrongInputTests`, `PairwiseTests`, ...) and a `load_tests` hook that also runs the doctests of `jsonpointer`.
- `jsonpointer-stubs/__init__.pyi` declares the public API. The new public function needs a stub line.

## Steps

1. **Add `is_valid(pointer)` to `jsonpointer.py`, after `resolve_pointer`.**
   - Return `False` if `pointer` is not a `str`. This keeps the "never raises" contract for any input.
   - Return `True` for `''`.
   - Return `False` if the string does not start with `/`.
   - Otherwise return `_RE_INVALID_ESCAPE.search(pointer) is None`. Reusing the class's pattern keeps the rule identical to `JsonPointer`.
   - No try/except: for a `str`, these checks cannot raise.
   - Add doctests: `True` for `''`, `'/a~0b'`, `'/a~1'`; `False` for `'a'`, `'/a~'`, `'/a~2'`. `load_tests` runs them.
   - Test: `python tests.py` runs the doctests.

2. **Add the stub to `jsonpointer-stubs/__init__.pyi`.** Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`.
   - Test: run a type checker if the repo has one (check `makefile` and `requirements-dev.txt`). Otherwise step 3 covers it.

3. **Add a `ValidityTests(unittest.TestCase)` class to `tests.py`, placed near `WrongInputTests`.**
   - `test_empty_string_is_valid`: `is_valid('')` is True.
   - `test_valid_pointers`: `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~01'`, `'/~10'`, `'/ '` are True.
   - `test_missing_leading_slash_is_invalid`: `'foo'`, `'a/b'`, `' /a'` are False.
   - `test_bad_tilde_is_invalid`: `'/a~2'`, `'/~x'`, `'/a~/b'` are False.
   - `test_lone_tilde_at_end_is_invalid`: `'/a~'` is False, and `'/a~/'` is False.
   - `test_agrees_with_JsonPointer`: for each sample above, `is_valid(p)` equals "`JsonPointer(p)` does not raise".
   - `test_never_raises`: non-str inputs (`None`, `1`, `b'/a'`, `['/a']`) return False and do not raise.
   - Test: `python tests.py ValidityTests -v` fails before step 1 (ImportError) and passes after.

4. **Run the whole suite.** Run `python tests.py` (or the repo's `tests.sh`) and confirm the existing tests still pass.

## Files changed
- `jsonpointer.py` (step 1)
- `jsonpointer-stubs/__init__.pyi` (step 2)
- `tests.py` (step 3)

## Assumptions
- A non-str input returns False rather than raising, since the ticket says "never raises".
- Reusing `_RE_INVALID_ESCAPE` means `is_valid` and `JsonPointer` cannot drift apart.
- No README or doc changes; the ticket names none.
