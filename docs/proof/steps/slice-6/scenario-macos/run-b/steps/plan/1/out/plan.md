# Plan: add is_valid(pointer) to jsonpointer.py

Ticket: `is_valid(pointer)` returns True when the string is a valid JSON pointer (the empty string, or a string starting with "/" in which every "~" is followed by "0" or "1"). It returns False otherwise and never raises. Add tests to tests.py.

## What the code shows

- `jsonpointer.py` already imports `re`. `JsonPointer` validates escapes with `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`. The module-level `escape` and `unescape` functions are at the end of the file. There is no `__all__`.
- `tests.py` imports names from `jsonpointer` explicitly (about lines 17-19). Its tests are `unittest.TestCase` classes. `load_tests` at the end adds the doctests from `jsonpointer` and `doc/tutorial.rst`.
- No existing code or docs use the name `is_valid`.
- The test command is `python3 -munittest` (the `make test` target).

## Steps

1. **Add the function to `jsonpointer.py`.** Place it after `unescape` at the end of the file.
   - Add a compiled regex: `_VALID_POINTER_RE = re.compile(r'(?:/(?:[^~]|~[01])*)?')`.
   - Add `def is_valid(pointer):` with a docstring and doctests. Examples: `is_valid('')` is True, `is_valid('/a~1b')` is True, `is_valid('/a~2')` is False.
   - Body: if `pointer` is not a `str`, return False. Otherwise return `_VALID_POINTER_RE.fullmatch(pointer) is not None`.
   - Files changed: `jsonpointer.py`.
   - Test: `python3 -munittest` passes. The new doctests run through `load_tests`.

2. **Add tests to `tests.py`.**
   - Add `is_valid` to the `from jsonpointer import ...` line.
   - Add `class IsValidTests(unittest.TestCase)` before `def load_tests`.
   - Valid inputs, each in a `subTest`: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'//'`, `'/ '`, `'/\xee'`, `'/a~0b'`, `'/a~1b'`, `'/~0~1'`, `'/~01'`.
   - Invalid inputs, each in a `subTest`: `'foo'`, `' /a'`, `'/a~'`, `'/a~2'`, `'/a~x'`, `'~0'`, `'/~'`, `'/a/b~'`.
   - Non-string inputs return False and do not raise: `None`, `0`, `b'/a'`, `['/a']`, `object()`.
   - Cross-check: for each string in the valid and invalid lists, `is_valid(p)` matches whether `JsonPointer(p)` constructs without raising `JsonPointerException`.
   - Files changed: `tests.py`.
   - Test: `python3 -munittest tests.IsValidTests -v` passes.

3. **Check for regressions.** Run `python3 -munittest`. All tests pass, and the count rises only by the new test methods. Do not change existing tests.

## Choices made

- Non-string input returns False. This keeps the "never raises" promise. It does not raise TypeError.
- The regex uses `fullmatch`, so the whole string must match. A `re.search` would accept partial matches.
- No README or doc changes, because the ticket does not ask for them.
