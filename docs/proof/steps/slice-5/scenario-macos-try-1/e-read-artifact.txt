# Plan: add is_valid(pointer) to jsonpointer.py

1. In jsonpointer.py, add a module-level function `is_valid(pointer)` after `resolve_pointer` and before `pairwise`.
2. Implementation:
   - If `pointer` is not a `str`, return False. The function never raises.
   - If `pointer == ''`, return True.
   - If the string does not start with "/", return False.
   - Reuse `JsonPointer._RE_INVALID_ESCAPE` (`(~[^01]|~$)`): return False when it matches, otherwise True. This covers every "~" that is not followed by "0" or "1", including a trailing "~".
   - Do not construct a JsonPointer, so no exception path is involved.
3. Add a docstring with doctests. Valid: "", "/", "/foo/bar", "/a~0b", "/a~1b". Invalid: "foo", "/a~", "/a~2", "/~", "~0". Non-str: None, 1.
4. In tests.py, add `class IsValidTests(unittest.TestCase)` and import `is_valid` in the existing `from jsonpointer import ...` line:
   - Valid: "", "/", "/foo", "/foo/0", "/a~0b", "/a~1b", "/~0~1".
   - Invalid: "foo", "~0", "a/b" (no leading slash); "/a~", "/~", "/a~2", "/~a", "/~/".
   - Non-string inputs (None, 1, b"/foo", [], {}) return False and do not raise.
5. Add `def is_valid(pointer: Any) -> bool: ...` to jsonpointer-stubs/__init__.pyi next to resolve_pointer (line 23).
6. Run `python tests.py` and the doctests in jsonpointer.py. Confirm all pass.
7. Commit with the Co-Authored-By trailer.
