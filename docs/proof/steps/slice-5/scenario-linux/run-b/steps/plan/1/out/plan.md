# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py (module-level helpers set_pointer, resolve_pointer, pairwise; JsonPointer class with _RE_INVALID_ESCAPE; escape/unescape at the bottom, no __all__), tests.py (unittest classes such as SpecificationTests; doctests loaded via load_tests from the jsonpointer module; top-level import `from jsonpointer import resolve_pointer, EndOfList, JsonPointerException, JsonPointer, set_pointer`), jsonpointer-stubs/__init__.pyi (typed stub for the public API).

## Steps

1. **Implement `is_valid` in `jsonpointer.py`.**
   - Files changed: `jsonpointer.py` only. Place it after `resolve_pointer`, before `pairwise`.
   - Behaviour: `if not isinstance(pointer, str): return False`; otherwise `return re.fullmatch(r'(?:/(?:[^~]|~[01])*)?', pointer) is not None`.
     - "" -> True; "/" -> True (one empty token); "/a/b" -> True; "/a~0b", "/a~1" -> True.
     - "a", "~0", "/a~", "/a~2", "/~" -> False.
   - No exception can escape: the type check guards non-strings, and regex matching on a str does not raise.
   - Docstring with doctests (doctests are loaded through `load_tests`, so unittest runs them).
   - Test: `python3 -m unittest` passes, including the new doctests.

2. **Add a typed stub in `jsonpointer-stubs/__init__.pyi`.**
   - Files changed: `jsonpointer-stubs/__init__.pyi`. Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`.
   - Test: `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` parses; if mypy or pyright is installed, run it on the stub.

3. **Add unit tests in `tests.py`.**
   - Files changed: `tests.py` only. Add `class IsValidTests(unittest.TestCase)` before `def load_tests`, and add `is_valid` to the existing `from jsonpointer import ...` line.
   - Valid cases: "", "/", "/foo", "/foo/0", "/a~0b", "/a~1b", "/~0~1", "//", "/ ", "/\xee".
   - Invalid str cases: "foo", " /foo", "/foo~", "/foo~2", "/~", "~0", "/a~x", "/a/b~", "\n".
   - Non-string inputs return False without raising: None, 0, b"/foo", [], JsonPointer("/foo").
   - Consistency: every valid case constructs `JsonPointer(s)` without error; every invalid str case makes `JsonPointer(s)` raise JsonPointerException.
   - Test: `python3 -m unittest tests.IsValidTests -v`, then the full `python3 -m unittest`.

4. **Verify the whole change.**
   - Run `python3 -m unittest` (full suite).
   - `git diff --stat` should show only `jsonpointer.py`, `jsonpointer-stubs/__init__.pyi` and `tests.py`.

## Notes / choices
- `fullmatch` with an explicit `[^~]` class keeps the check linear and checks the leading "/", which `_RE_INVALID_ESCAPE` does not do.
- The stub update goes slightly beyond the ticket, to keep the shipped stub consistent with the public API. Drop it if a minimal diff is preferred.
