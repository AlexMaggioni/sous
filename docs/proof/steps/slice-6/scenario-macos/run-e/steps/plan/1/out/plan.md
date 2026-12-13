# Plan: add is_valid(pointer) to jsonpointer.py

Files: jsonpointer.py (new module-level function), tests.py (new test class).
Existing code: `set_pointer` and `resolve_pointer` are module-level functions near the top of jsonpointer.py. tests.py uses `unittest` and imports names from `jsonpointer` at the top.

1. In jsonpointer.py, add `is_valid(pointer)` as a module-level function after `resolve_pointer`, with a docstring.
2. Implementation: return False if `pointer` is not a `str`. Otherwise return `re.fullmatch(r'|/(?:[^~]|~[01])*', pointer) is not None`. Use fullmatch, not `$`, so a trailing newline does not match. Never raise.
3. In tests.py, add `class IsValidTests(unittest.TestCase)` and import `is_valid` in the existing `from jsonpointer import ...` line.
4. Positive tests: "", "/", "/foo", "/foo/bar", "/~0", "/~1", "/a~0b~1c", "//", "/a b".
5. Negative tests: "foo", "~0", "/~", "/~2", "/a~", "/a~x", "/a/~", "/foo\n".
6. Never-raises tests: None, 0, b"/foo", [], {} each return False.
7. Run `.sous/scripts/tests.sh` (or `python -m unittest tests`) and confirm the new tests pass and the rest stay green.
8. Assumption: "/" and "//" are valid under the ticket's definition (starts with "/", every "~" followed by 0 or 1).
