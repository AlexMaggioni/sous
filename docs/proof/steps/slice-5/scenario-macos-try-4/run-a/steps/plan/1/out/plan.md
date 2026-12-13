# Plan: add is_valid(pointer) to jsonpointer.py

Context read: `jsonpointer.py` defines `JsonPointer`, `escape`/`unescape`, and the
module-level helpers (`resolve_pointer`, `set_pointer`, `pairwise`). Escape checks
already use the regex `(~[^01]|~$)` inside `JsonPointer.__init__`. `tests.py` has
one `unittest.TestCase` class per topic (e.g. `WrongInputTests`, `AltTypesTests`)
and imports from `jsonpointer` at the top (`from jsonpointer import resolve_pointer, ...`).
Tests run with `python3 -munittest` (makefile `test`).

1. **Add `is_valid` to `jsonpointer.py`.**
   Place it after `unescape` at the module end, or after `pairwise`, with a docstring.
   Behavior:
   - Return False if `pointer` is not a `str` (guard with `isinstance`, so it never raises).
   - Return True if `pointer == ''`.
   - Return False if `pointer` does not start with `/`.
   - Return True if every `~` is followed by `0` or `1`, using the existing
     `_RE_INVALID_ESCAPE` pattern check: `not _RE_INVALID_ESCAPE.search(pointer)`.
     Note: the regex also flags a trailing `~`, which is the desired behavior.
   - Wrap the body in no try/except; the checks cannot raise on a str.
   Files changed: `jsonpointer.py`.
   Test: `python3 -c "import jsonpointer as j; print(j.is_valid('/a~'), j.is_valid('/a~0'))"`
   prints `False True`.

2. **Add tests to `tests.py`.**
   Add a new class `IsValidTests(unittest.TestCase)` before `load_tests`, and add
   `is_valid` to the `from jsonpointer import ...` line.
   Cases (each as a `self.subTest` or separate assert):
   - `''` → True
   - `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~01'` → True
   - `'foo'`, `'a/b'`, `'~0'` (no leading slash) → False
   - `'/a~'`, `'/a~2'`, `'/a~x'`, `'~'` → False
   - `None`, `1`, `b'/a'` → False (never raises)
   - A test named `test_decide_asked_for_this` checking `is_valid('/a~') is False`,
     added only when decide asks for it (entry 1: it will).
   Files changed: `tests.py`.
   Test: `python3 -munittest tests.IsValidTests -v`; then `python3 -munittest` for the full suite.

3. **Verify nothing else changed.**
   Run `python3 -munittest` and confirm all tests pass (pre-existing doctests included).
   Files changed: none.
