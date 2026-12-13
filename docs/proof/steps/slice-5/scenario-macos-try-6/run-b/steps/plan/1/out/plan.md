# Plan: is_valid(pointer) for JSON Pointer validation

## Context read
- `jsonpointer.py` defines `set_pointer`, `resolve_pointer`, `JsonPointer` (its `__init__` checks escapes with `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`, then splits on "/"), `escape`, `unescape`. Public functions are module-level with docstrings holding doctests, and `load_tests` runs doctests for the module.
- `jsonpointer-stubs/__init__.pyi` mirrors the public API with type stubs (line 16-25 for functions).
- `tests.py` uses unittest classes (`SpecificationTests`, `AltTypesTests`, ...) and imports names from `jsonpointer` at the top (line 19-21). Test runs via `python3 -m unittest` (tests.py is the test module; `load_tests` adds doctests).
- No existing `is_valid` in the code.

## Steps

1. **Add `is_valid(pointer)` to `jsonpointer.py`.**
   - Files: `jsonpointer.py` (new module-level function, placed after `resolve_pointer`, before `pairwise`).
   - Behavior: return False if `pointer` is not a `str`. Otherwise return True when `pointer` fully matches a compiled regex `(/([^~]|~[01])*)?`, which accepts the empty string or a string starting with "/" where every "~" is followed by "0" or "1". Return False otherwise. The function must not raise for any input, so do not call `JsonPointer(...)`, because it raises on bad input. Use `re.fullmatch` or a precompiled pattern with `.fullmatch`. Note: `[^~]` matches "/" and newlines, which is correct for RFC 6901.
   - Docstring with short doctests (`is_valid('') is True`, `is_valid('/a~0b') is True`, `is_valid('/a~2') is False`, `is_valid('a') is False`, `is_valid(None) is False`), so the module's doctest suite covers them too.
   - Test: `python3 -m unittest` passes, including the new doctests.

2. **Add a stub to `jsonpointer-stubs/__init__.pyi`.**
   - Files: `jsonpointer-stubs/__init__.pyi`, one line: `def is_valid(pointer: Any) -> bool: ...`, next to `resolve_pointer`.
   - Test: `python3 -m py_compile jsonpointer-stubs/__init__.pyi` is not valid for .pyi, so check with `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` and confirm it parses.

3. **Add unit tests to `tests.py`.**
   - Files: `tests.py`. Add `is_valid` to the `from jsonpointer import ...` line (lines 19-21). Add a new class `IsValidTests(unittest.TestCase)` near the end, before `VerboseExceptionsTests`.
   - Cases:
     - Valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'//'`, `'/a~0b'`, `'/a~1b'`, `'/~01'`, `'/ '`, `'/a%20b'`, `'/é'`, a value with a trailing "/" such as `'/foo/'`.
     - Invalid: `'foo'` (no leading "/"), `'/foo~'` (trailing "~"), `'/a~2'`, `'/~'`, `'~0'`, `'/a~x'`.
     - Non-string inputs return False and do not raise: `None`, `1`, `b'/foo'`, `['/foo']`, `JsonPointer('/foo')`.
     - Consistency check: for each valid string, `JsonPointer(s)` constructs without error; for each invalid string from the list, `JsonPointer(s)` raises `JsonPointerException` (only for str inputs). This ties the new function to the existing parser.
   - Test: `python3 -m unittest tests.IsValidTests -v` passes, then full `python3 -m unittest` passes.

4. **Verify the whole change.**
   - Run `python3 -m unittest` in full and confirm no failures or errors. Run `git diff --stat` to confirm only `jsonpointer.py`, `jsonpointer-stubs/__init__.pyi` and `tests.py` changed.

## Files changed in total
- `jsonpointer.py`
- `jsonpointer-stubs/__init__.pyi`
- `tests.py`

## Open choices (I picked these)
- Non-str input returns False rather than raising a TypeError, to meet "never raises".
- Stub update is included because the stubs mirror the public API. Drop step 2 if the stubs are meant to stay as they are.
