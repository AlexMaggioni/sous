# Plan: add is_valid(pointer) to jsonpointer.py

1. In jsonpointer.py, add `def is_valid(pointer)` after `resolve_pointer` (before `pairwise`), as a module-level function like `set_pointer`/`resolve_pointer`.
2. Implementation, wrapped in try/except Exception returning False (guarantees "never raises", including non-str input):
   - If not isinstance(pointer, str): return False.
   - If pointer == "": return True.
   - If not pointer.startswith("/"): return False.
   - Every "~" must be followed by "0" or "1": `re.search(r'~(?![01])', pointer) is None`.
   - Docstring with doctest examples (the module's doctests run under `python3 -munittest` via load_tests).
3. Add `def is_valid(pointer: Any) -> bool: ...` to jsonpointer-stubs/__init__.pyi to keep the stub in sync.
4. In tests.py, import is_valid in the existing `from jsonpointer import ...` line and add `class IsValidTests(unittest.TestCase)` before `load_tests`. Cases:
   - True: "", "/", "/foo", "/foo/0", "/foo/", "/a~0b", "/a~1b", "/~0~1"
   - False: "foo", "a/b", "~0" (no leading slash), "/~", "/~2", "/a~", "/a~x"
   - False, no raise: None, 1, b"/foo", []
5. Run `python3 -munittest` (makefile `test` target) and report the actual output.
6. No commit unless the workflow asks for one; the ticket does not request it.
