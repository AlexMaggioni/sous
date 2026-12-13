# Plan: add is_valid(pointer) to jsonpointer.py

Context: jsonpointer.py has module-level helpers `escape` and `unescape` (around line 443), and `tests.py` imports names from `jsonpointer` at lines 19-21 and groups tests in `unittest.TestCase` classes. Tests run with `python3 -munittest` (makefile `test` target). `load_tests` also runs doctests from jsonpointer.

1. In `jsonpointer.py`, add `def is_valid(pointer):` after `unescape`, with a short docstring. Rule: return True if `pointer == ""`, or if `pointer` is a `str` that starts with "/" and every "~" is immediately followed by "0" or "1". Return False otherwise.
2. Never raise: check `isinstance(pointer, str)` first and return False for any non-string (None, int, bytes, list). Use a regex or a simple loop; the regex form `re.fullmatch(r'(/([^~]|~[01])*)?', pointer)` also covers the empty string. Import `re` only if the regex form is used.
3. In `tests.py`, add `IsValidTests(unittest.TestCase)` and import `is_valid` in the existing `from jsonpointer import ...` block (lines 19-21). Cover:
   - "" is valid; "/" is valid (one empty key); "/foo", "/foo/bar", "/a//b" are valid.
   - "/~0", "/~1", "/a~0b/~1" are valid.
   - "foo" (no leading slash) is invalid; "/~" , "/~2", "/a~", "/~x", "~0" are invalid.
   - Non-strings (None, 0, b"/", [], {}) return False without raising.
4. Do not change any existing function or test.
5. Run `python3 -munittest` and confirm all tests pass, including the new ones.
