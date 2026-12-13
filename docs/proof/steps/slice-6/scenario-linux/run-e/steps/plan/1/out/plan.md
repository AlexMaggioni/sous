# Plan: add is_valid(pointer) to jsonpointer.py

1. jsonpointer.py: add `is_valid(pointer)` as a module-level function, placed after `resolve_pointer` (public API, next to the other module functions). Give it a docstring with doctest examples (`''`, `'/a/b'`, `'/a~0b'`, `'/a~2'` -> False, no leading slash -> False), since `load_tests` runs doctests on the module.
2. Implementation: return False for any non-`str` input (so it never raises, including None or ints). Otherwise `re.fullmatch(r'(?:/(?:[^~]|~[01])*)?', pointer)`. Use fullmatch rather than `^...$` so a trailing newline is not accepted. `re` is already imported.
3. jsonpointer-stubs/__init__.pyi: add the `is_valid(pointer: object) -> bool` stub, since the package ships stubs for its public functions.
4. tests.py: import `is_valid` in the existing `from jsonpointer import ...` block; add `IsValidTests(unittest.TestCase)` covering: empty string True; "/" True (single empty key); "/a/b", "/a~0b", "/a~1b", "/~0~1" True; "a", "a/b", "~0" False (no leading slash); "/a~", "/a~2", "/~", "/a~x" False; "/a\n" False (newline); non-str (None, 1, b"/a", [], {}) return False without raising.
5. Run `python3 -munittest` (makefile `test` target) and confirm all tests including doctests pass. Check `git diff` contains only jsonpointer.py, the .pyi stub and tests.py.
6. Commit to the working branch and hand off to implementation review.

Decisions: non-str input returns False (ticket says "never raises"). Function is not added to `__all__` since the module has none.
