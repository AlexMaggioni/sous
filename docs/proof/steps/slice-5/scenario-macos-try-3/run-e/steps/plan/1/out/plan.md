# Plan: add is_valid(pointer) to jsonpointer.py

1. In jsonpointer.py, add a module-level `is_valid(pointer)` next to `resolve_pointer`. Return False if `pointer` is not a `str` (the ticket says it never raises, so any input type is handled). Otherwise return `re.fullmatch(r'(?:/(?:[^~]|~[01])*)*', pointer) is not None`. This matches "" and every valid pointer. `fullmatch` means a trailing newline cannot slip through.
2. Do not reuse `JsonPointer(...)` for the check. Its constructor raises on bad input, so using it would need a broad try/except. The regex cannot raise for a str.
3. In tests.py, add `IsValidTests(unittest.TestCase)` with these cases:
   - Valid: "", "/", "/foo", "/foo/bar", "/a~0b", "/a~1b", "/~0~1", "/0", "/a//b" (empty segments are valid), "/a b".
   - Invalid: "foo" (no leading slash), "~0", "/a~", "/a~2", "/~", "/a~x", "//~", "/a/~".
   - Non-str input returns False without raising: None, 1, b"/foo", [], {}.
   - "/foo\n" returns False.
4. Add `is_valid` to the existing `from jsonpointer import ...` line in tests.py.
5. Add `def is_valid(pointer: object) -> bool: ...` to jsonpointer-stubs/__init__.pyi.
6. Run the test suite (`python -m unittest tests`, or `tests.sh` if it exists) and confirm the new tests pass.
