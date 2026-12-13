# Plan: `is_valid(pointer)` in jsonpointer.py

## What the code looks like now

- `jsonpointer.py` (module-level functions `set_pointer`, `resolve_pointer`, `pairwise`; class `JsonPointer`, whose `__init__` already rejects invalid escapes with `_RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')` and raises `JsonPointerException`). `is_valid` must not raise, so it stays separate from the constructor and does not reuse the raising path.
- `tests.py`: unittest classes, one per topic (for example `WrongInputTests`, `VerboseExceptionsTests`). The import line at the top imports names from `jsonpointer` explicitly. `load_tests` adds the doctests of `jsonpointer` too.
- `jsonpointer-stubs/__init__.pyi`: type stubs for the public functions. A new public function needs a stub entry.

## Steps

1. **Add `is_valid` to `jsonpointer.py`.**
   - Files changed: `jsonpointer.py` (new module-level function after `resolve_pointer`, before `pairwise`).
   - Behavior: `def is_valid(pointer)` returns `False` when `pointer` is not a `str`. Otherwise it returns `True` when `pointer == ''`, or when `pointer.startswith('/')` and `re.search(r'~(?![01])', pointer)` finds no match. The lookahead also catches a `~` at the end of the string, because `(?![01])` succeeds at the end.
   - Add a docstring with doctest examples: `is_valid('/a/b') is True`, `is_valid('/a~') is False`, `is_valid('a') is False`. The doctests run through `load_tests`.
   - Test: `python3 -munittest` passes, including the new doctests.

2. **Add the stub to `jsonpointer-stubs/__init__.pyi`.**
   - Files changed: `jsonpointer-stubs/__init__.pyi`, one line `def is_valid(pointer: object) -> bool: ...` next to the other module-level functions.
   - Test: `python3 -c "import ast,sys; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` parses. If mypy is installed, `mypy tests.py` passes.

3. **Add tests to `tests.py`.**
   - Files changed: `tests.py`. Add `is_valid` to the `from jsonpointer import ...` line. Add a new class `IsValidTests(unittest.TestCase)` before `load_tests`.
   - Valid cases (assert `True`): `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'//'`, `'/~0'`, `'/~1'`, `'/a~1b'`, `'/a~0b~1'`, `'/a b'`.
   - Invalid cases (assert `False`): `'foo'` (no leading slash), `'~0'` (no leading slash), `'/a~'` (lone trailing `~`), `'/a~2'`, `'/a~x'`, `'/~'`, `'/a/b~'` (trailing `~` in a later segment).
   - Non-string inputs (assert `False`, no exception): `None`, `1`, `b'/a'`, `['/a']`.
   - Consistency check: for each valid case, `JsonPointer(p)` constructs without error. For each invalid case that has a bad escape or no leading slash, `JsonPointer(p)` raises `JsonPointerException`.
   - Test: `python3 -munittest tests.IsValidTests -v` passes. Then `python3 -munittest` passes in full.

4. **Check that nothing else changed behavior.**
   - Files changed: none.
   - Test: `python3 -munittest` runs the full suite with no new failures. Run `git diff --stat` and confirm only `jsonpointer.py`, `tests.py`, and `jsonpointer-stubs/__init__.pyi` changed.

## Decisions and assumptions

- A non-string input returns `False`. The ticket says "never raises", and `False` is the only reasonable answer for a non-string.
- The empty string is valid, as the ticket says.
- `is_valid` does not check array indices or whether the pointer resolves against a document. The ticket asks only for syntax.
- No helpers are needed. The plan is one function, one test class, one stub line.
