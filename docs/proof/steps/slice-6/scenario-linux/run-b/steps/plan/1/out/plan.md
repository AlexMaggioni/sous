# Plan: add `is_valid(pointer)` to jsonpointer.py

Goal: `is_valid(pointer)` returns True if `pointer` is "" or starts with "/" and every "~" is followed by "0" or "1"; otherwise False. It never raises, so non-string input returns False.

Findings from reading the code:
- `jsonpointer.py` has module-level public helpers (`set_pointer`, `resolve_pointer`, `pairwise`) placed before the classes. The new function goes next to them, after `resolve_pointer`.
- The class `JsonPointer` already has `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`. The new check uses its own fullmatch regex, so it does not depend on the class.
- `tests.py` imports names directly from `jsonpointer` and has one `unittest.TestCase` class per topic. `load_tests` already runs the module doctests, so doctest examples in the new docstring also run.
- `jsonpointer-stubs/__init__.pyi` mirrors the public API. The new function should be added there too.
- The test command is `python3 -munittest` (makefile `test` target).

Steps:

1. **Implement `is_valid` in `jsonpointer.py`.**
   - Files: `jsonpointer.py`.
   - Add a module-level compiled regex `_RE_VALID_POINTER = re.compile(r'(?:/(?:[^~]|~[01])*)?')`, matched with `fullmatch` so a trailing newline does not match. The pattern is unambiguous, so matching is linear.
   - `def is_valid(pointer):` returns `False` if `not isinstance(pointer, str)`. Otherwise it returns `_RE_VALID_POINTER.fullmatch(pointer) is not None`. Include a short docstring with doctest examples (`''`, `'/a/~0'`, `'/~2'`, `'a'`).
   - Test: `python3 -munittest` (doctests run through `load_tests`). Before editing any file, run the required sleep command first, as the implement-step instruction says.

2. **Add the stub.**
   - Files: `jsonpointer-stubs/__init__.pyi`.
   - Add `def is_valid(pointer: object) -> bool: ...` after `resolve_pointer`.
   - Test: `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` parses the file. The full run in step 4 also covers it indirectly.

3. **Add tests to `tests.py`.**
   - Files: `tests.py`.
   - Add `is_valid` to the `from jsonpointer import ...` line.
   - Add a class `IsValidTests(unittest.TestCase)` with these tests:
     - Valid: `''`, `'/'`, `'/foo'`, `'//'`, `'/a/b~0c~1d'`, `'/~0'`, `'/~1'`, `'/~01'`, `'/a\n'` (a newline is an ordinary character).
     - Invalid: `'foo'`, `'x/'`, `'~'`, `'/~'`, `'/a~'`, `'/~2'`, `'/~a'`, `'/a/~'`, `'/a~/b'`, `' /a'`.
     - Non-string input returns False and does not raise: `None`, `1`, `b'/a'`, `['/a']`, `object()`.
     - Consistency: for every valid example, `JsonPointer(p)` does not raise. This ties `is_valid` to the existing parser.
   - Test: `python3 -munittest tests.IsValidTests -v`, then the full `python3 -munittest`.

4. **Full verification.**
   - Run `python3 -munittest` and confirm all tests pass, including the new doctests and `IsValidTests`.
   - Check `git status`: only `jsonpointer.py`, `jsonpointer-stubs/__init__.pyi` and `tests.py` should change.

Decisions:
- Non-string input returns False instead of raising TypeError, to satisfy "never raises".
- A "/" inside a token is accepted, because in RFC 6901 every "/" is a separator and needs no escape.
- No change to `JsonPointer` or existing behaviour.
