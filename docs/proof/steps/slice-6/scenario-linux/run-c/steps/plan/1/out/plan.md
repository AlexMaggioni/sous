# Plan: add `is_valid(pointer)` to jsonpointer.py

Context from reading the code:
- `jsonpointer.py` is a single module. `JsonPointer` validates escapes with the class attribute `_RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')` in `__init__`, and `escape`/`unescape` are module-level helpers near the end of the file. The module has no `__all__`.
- `jsonpointer-stubs/__init__.pyi` mirrors the public API for type checkers. A new public function should be declared there too.
- `tests.py` uses `unittest.TestCase` classes (e.g. `WrongInputTests`, `PairwiseTests`) and imports names explicitly from `jsonpointer` at the top (lines 19-22). `make test` runs `python3 -munittest`, and `load_tests` also adds the module doctests and `doc/tutorial.rst`.

Steps:

1. **Implement `is_valid` in `jsonpointer.py`.** Add a module-level function (place it after `unescape`, near the other helpers):
   - Signature `def is_valid(pointer):`, with a docstring that includes a few doctest examples (`''` -> True, `'/'` -> True, `'/a~0b'` -> True, `'a'` -> False, `'/a~2'` -> False, `'/a~'` -> False, `None` -> False).
   - Return False unless `isinstance(pointer, str)`. This keeps the "never raises" promise for non-string input such as `None` or `1`.
   - Return True if `pointer == ''`.
   - Otherwise return `pointer.startswith('/') and not _RE_INVALID_ESCAPE.search(pointer)`, reusing the existing `JsonPointer._RE_INVALID_ESCAPE` pattern so the escape rule is defined in one place.
   - Files changed: `jsonpointer.py` only.
   - Test: `python3 -munittest` and the doctests added in step 3 pass. Run `python3 -c "import jsonpointer as j; print(j.is_valid(None), j.is_valid(''), j.is_valid('/~'))"` and confirm the output is `False True False`.

2. **Update the type stub `jsonpointer-stubs/__init__.pyi`.** Add `def is_valid(pointer: Any) -> bool: ...` next to the other module-level function declarations.
   - Files changed: `jsonpointer-stubs/__init__.pyi` only.
   - Test: if mypy or pyright is installed, run it on a small file that calls `jsonpointer.is_valid`. Otherwise check by reading that the signature matches step 1.

3. **Add tests to `tests.py`.** Add a new `class IsValidTests(unittest.TestCase)` near `WrongInputTests`, and add `is_valid` to the `from jsonpointer import ...` list at lines 20-22.
   - Valid cases: `''`, `'/'`, `'/foo'`, `'/foo/bar'`, `'/a~0b'`, `'/a~1b'`, `'/~0~1'`, `'//'` (empty token is allowed).
   - Invalid cases: `'foo'` (no leading slash), `'a/b'`, `'/a~'` (trailing tilde), `'/a~2'`, `'/a~x'`, `'~0'` (no leading slash), `'/a~~'`.
   - Non-string input returns False and does not raise: `None`, `1`, `b'/a'`, `['/a']`.
   - Consistency check: for each valid example, `JsonPointer(p)` must not raise. For each invalid example that starts with `/`, `JsonPointer(p)` must raise `JsonPointerException`.
   - Files changed: `tests.py` only.
   - Test: `python3 -munittest tests.IsValidTests -v`, then the full suite `python3 -munittest`. Both must pass.

4. **Doctests.** The examples in step 1's docstring run through `load_tests`, which adds `doctest.DocTestSuite(jsonpointer)`. Confirm they are collected: `python3 -munittest -v 2>&1 | grep is_valid`, or run `python3 -m doctest -v jsonpointer.py | tail -3`.

5. **Final check.** Run `make test`. Check `git diff --stat` shows only `jsonpointer.py`, `jsonpointer-stubs/__init__.pyi`, and `tests.py` changed.

Out of scope: changing `JsonPointer.__init__` or its error messages, and changing the README or doc files.
