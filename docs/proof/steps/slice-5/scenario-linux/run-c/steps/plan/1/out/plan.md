# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py (JsonPointer uses `_RE_INVALID_ESCAPE = '(~[^01]|~$)'` and
`_RE_ARRAY_INDEX` with `fullmatch`; public helpers are module-level functions such as
`resolve_pointer`, `set_pointer`). tests.py uses one unittest.TestCase class per topic
(e.g. `WrongInputTests`, `ComparisonTests`) and `load_tests` at the end for doctests.
`jsonpointer-stubs/__init__.pyi` mirrors the public API.

1. **jsonpointer.py: add `is_valid(pointer)`** as a module-level function, placed after
   `resolve_pointer`. Docstring with doctest examples (`''`, `'/'`, `'/foo/bar'`, `'/a~0b'`,
   `'/a~2'` -> False, `'foo'` -> False).
   Logic: return False if `pointer` is not a `str` (so it never raises on odd input).
   Otherwise `return re.fullmatch(r'(?:/(?:[^~]|~[01])*)*', pointer) is not None`.
   This accepts the empty string (zero segments), and any string starting with "/" in which
   every "~" is followed by "0" or "1". It does not touch JsonPointer itself.
   Test: `python3 -m doctest jsonpointer.py` (or the unittest run below).

2. **tests.py: add `class IsValidTests(unittest.TestCase)`** placed before `DocExampleTests`
   (after `DefaultDictTests`). Cases:
   - valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'//'`, `'/a~0b'`, `'/a~1b'`, `'/~0/~1'`,
     `'/a%20b'`, `'/ '`, `'/~01'` (escape `~0` then literal `1`).
   - invalid: `'foo'`, `'a/b'`, `'~0'` (no leading slash), `'/a~'` (trailing ~),
     `'/a~2'`, `'/~a'`, `'/a~'`, `'/~/'`.
   - non-str input returns False without raising: `None`, `1`, `b'/a'`, `['/a']`.
   - consistency: for each valid sample, `JsonPointer(s)` constructs without exception;
     for each invalid escape/prefix sample (`'~0'`, `'/a~'`, `'/a~2'`, `'/~a'`), `JsonPointer(s)`
     raises JsonPointerException.
   Update the `from jsonpointer import ...` line to import `is_valid`.
   Test: `python3 -m unittest tests.IsValidTests -v`, then full `python3 -m unittest` (or `make test`).

3. **jsonpointer-stubs/__init__.pyi: add `def is_valid(pointer: object) -> bool: ...`**
   next to `resolve_pointer`, so the stub stays in step with the public API.
   This file is not named in the ticket; it is a small, public-API-consistency change and can be
   dropped if the reviewer prefers the ticket's two files only.
   Test: `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"`.

4. **Full check:** run `python3 -m unittest` and confirm all existing tests still pass
   alongside the new ones. Commit is out of scope for this step.

Files changed: jsonpointer.py, tests.py, jsonpointer-stubs/__init__.pyi.
