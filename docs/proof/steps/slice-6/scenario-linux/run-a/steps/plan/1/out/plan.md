PLAN for ticket: add is_valid(pointer) to jsonpointer.py, with tests in tests.py

Context read: jsonpointer.py (module-level functions set_pointer, resolve_pointer, pairwise; JsonPointer class with
_RE_INVALID_ESCAPE; no __all__). tests.py: unittest classes per topic, then load_tests() adding doctests for
jsonpointer and doc/tutorial.rst. Tests run with `python3 -munittest` (makefile `test`).
jsonpointer-stubs/__init__.pyi lists module-level functions, so the stub gets the new signature too.

1. jsonpointer.py: add module-level function after `pairwise` (before `class JsonPointerException`), with a docstring
   and doctest examples. Implementation:
   - if not isinstance(pointer, str): return False
   - return bool(_RE_VALID_POINTER.fullmatch(pointer)) where
     _RE_VALID_POINTER = re.compile(r'(?:/(?:[^~]|~[01])*)*')
     (empty string matches; each "/" starts a segment; every "~" must be followed by 0 or 1).
   - Does not call JsonPointer, so there is no exception path.
   Test: `python3 -munittest` runs the new doctests; `python3 -c "import jsonpointer as j; print(j.is_valid('/a~0'))"`.

2. jsonpointer-stubs/__init__.pyi: add `def is_valid(pointer: object) -> bool: ...` next to resolve_pointer/pairwise.
   Test: `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` (syntax check).

3. tests.py: add `class IsValidTests(unittest.TestCase)` before `def load_tests`, with:
   - valid: '', '/', '/foo', '/foo/bar', '/a~0', '/a~1', '/~01', '/a/b//c', '/ ', '/a\n'
   - invalid: '/a~', '/a~2', '/a~~0', '~0', 'foo', '/a~x', '~', ' /a'
   - non-strings return False without raising: None, 0, b'/a', ['/a'], object()
   - test_decide_asked_for_this (checks is_valid('/a~') is False) ONLY if the decide step asks for it.
   Test: `python3 -munittest tests.IsValidTests -v`, then full `python3 -munittest`.

4. Verification: run the full suite `python3 -munittest` and confirm all tests pass before handing off.
   No other files change. No commit unless the run asks for one.
