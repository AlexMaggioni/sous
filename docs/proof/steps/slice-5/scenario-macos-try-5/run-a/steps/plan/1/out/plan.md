# Plan: add is_valid(pointer) to jsonpointer.py

## What the code does today

- `jsonpointer.py` defines public functions (`set_pointer`, `resolve_pointer`, `pairwise`, `escape`, `unescape`) and the `JsonPointer` class. `JsonPointer.__init__` already rejects bad escapes with `_RE_INVALID_ESCAPE = '(~[^01]|~$)'` and rejects a leading character other than `/`.
- `unescape`/`escape` are module-level helpers. There is no existing validity predicate.
- `tests.py` imports from `jsonpointer` at the top (`from jsonpointer import resolve_pointer, EndOfList, JsonPointerException, JsonPointer, set_pointer`). Test classes are `unittest.TestCase` subclasses. `load_tests` adds doctests from the module.
- `jsonpointer-stubs/__init__.pyi` declares the public API, so a new public function belongs there too.

## Steps

1. **Implement `is_valid` in `jsonpointer.py`.**
   - Files changed: `jsonpointer.py`.
   - Place the function after `resolve_pointer` (before `pairwise`), with a docstring and a doctest or two.
   - Logic: return False if `pointer` is not a `str`. Otherwise return `bool(re.fullmatch(r'(?:/(?:[^/~]|~[01])*)*', pointer))`. This matches the empty string, and any string made of `/` segments where each `~` is followed by `0` or `1`. The two alternatives inside each segment start with different characters, so the regex does not backtrack badly.
   - Wrap nothing else in try/except. The `isinstance` check and `re.fullmatch` cannot raise for a str, so the function never raises.
   - Test: `python3 -c "import jsonpointer as j; print([j.is_valid(s) for s in ['', '/', '/a', '/a~0', '/a~1', '/a~', '/a~2', 'a', '/~', None, 3]])"` prints `[True, True, True, True, True, False, False, False, False, False, False]`.

2. **Add the stub to `jsonpointer-stubs/__init__.pyi`.**
   - Files changed: `jsonpointer-stubs/__init__.pyi`.
   - Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`.
   - Test: `grep -n is_valid jsonpointer-stubs/__init__.pyi` shows the line. If mypy is in `requirements-dev.txt` or the makefile, run it on the stub; otherwise skip and say so.

3. **Add tests to `tests.py`.**
   - Files changed: `tests.py`.
   - Add a new class `IsValidTests(unittest.TestCase)` after the existing test classes, before `load_tests`. Add `is_valid` to the `from jsonpointer import ...` line.
   - Cases, each as an assertion:
     - valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0'`, `'/a~1'`, `'/a~0~1b'`, `'//'`, `'/a b'`, `'/%20'`, `'/\xee'`.
     - invalid: `'a'`, `'foo/bar'`, `'/a~'`, `'/a~2'`, `'/a~x'`, `'~0'`, `'/~'`, `'/a~/b'`.
     - non-string input returns False without raising: `None`, `1`, `b'/a'`, `['/a']`.
     - agreement with `JsonPointer` on the escape rule: for each string in the valid list, `JsonPointer(s)` does not raise, and for each invalid string that starts with `/`, `JsonPointer(s)` raises `JsonPointerException`.
   - Test: `python3 -m unittest tests -v` passes, and the new class appears in the output.

4. **Run the full suite.**
   - Test: `python3 -m unittest tests` and confirm zero failures. Doctests run through `load_tests`, so the new doctests are covered too.

## Decisions and assumptions

- Non-string input returns False. The ticket says the argument is a string and that the function never raises, so False is the safe answer.
- The check follows RFC 6901 as the ticket states it. It does not check array indices. Index validity stays with `JsonPointer`.
- No change to `JsonPointer` or to `resolve_pointer`. The ticket adds one function only.
