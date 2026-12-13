# Plan: add `is_valid(pointer)` to jsonpointer.py

## What the code looks like today

- `jsonpointer.py` defines module-level functions (`set_pointer`, `resolve_pointer`, `pairwise`, `escape`, `unescape`) and the `JsonPointer` class. `JsonPointer.__init__` already rejects an invalid `~` escape with `_RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')`, and it rejects a non-empty pointer that does not start with `/`.
- `escape` and `unescape` are plain string helpers at the bottom of the module.
- `tests.py` uses `unittest.TestCase` classes (`SpecificationTests`, `WrongInputTests`, and so on) and runs doctests through `load_tests`. The imports at the top are `from jsonpointer import resolve_pointer, EndOfList, JsonPointerException, JsonPointer, set_pointer`.
- `jsonpointer-stubs/__init__.pyi` declares the public functions with type hints. It lists `resolve_pointer` at line 23.

## Steps

1. **Add `is_valid` to `jsonpointer.py`.**
   - Files changed: `jsonpointer.py`.
   - Place the function after `resolve_pointer` and before `pairwise`, so it sits with the other module-level functions.
   - Signature: `def is_valid(pointer):`. It returns `True` when `pointer` is a `str` that is either `""` or starts with `/` and has no `~` that is not followed by `0` or `1`. Otherwise it returns `False`.
   - Never raise. Check `isinstance(pointer, str)` first, and return `False` for any other type. Do not call `JsonPointer(...)` and catch its exception, because that path could raise for unexpected input. A regex check is enough: `re.fullmatch(r'|/(?:[^~]|~[01])*', pointer)` covers the rule. Make sure the regex has no way to raise (it compiles at import time as a module constant, for example `_RE_VALID_POINTER`).
   - Add a short docstring with two or three doctest examples: `is_valid('')` is `True`, `is_valid('/a/~0~1')` is `True`, and `is_valid('/a~2')` is `False`. The existing `load_tests` already picks up doctests from the module, so these run in the suite.
   - Test: `python -m doctest jsonpointer.py` passes, and `python tests.py` stays green.

2. **Add tests to `tests.py`.**
   - Files changed: `tests.py`.
   - Add `is_valid` to the import from `jsonpointer` at the top of the file.
   - Add a new `unittest.TestCase` class, `IsValidTests`, placed after `VerboseExceptionsTests` and before `DocExampleTests`.
   - Cover these cases:
     - Valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~0~1'`, and `'/a b/c%d'`, which contain no invalid escapes.
     - Invalid: `'foo'` (no leading slash), `'/a~'` (trailing tilde), `'/a~2'`, `'/a~x'`, `'~0'` (no leading slash), and `'/a~'` again in the middle position such as `'/a~/b'`.
     - Non-string input returns `False` and does not raise: `None`, `1`, `b'/a'`, `['/a']`, `object()`.
   - Assert the result with `assertIs(..., True)` and `assertIs(..., False)` so truthy values do not pass by accident.
   - Test: run `python -m unittest tests.IsValidTests -v`, then the full `python tests.py`.

3. **Update the type stub.**
   - Files changed: `jsonpointer-stubs/__init__.pyi`.
   - Add `def is_valid(pointer: Any) -> bool: ...` next to the `resolve_pointer` stub so type checkers know the function exists.
   - Test: `python -c "import ast,sys; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` parses the stub without error.

## Out of scope

- No change to `JsonPointer.__init__` or its error behavior. `is_valid` is a separate check.
- No change to `README.md` or `doc/`. The ticket does not ask for documentation.

## Assumptions

- A pointer that is not a `str` counts as invalid. The ticket says "the string is a valid JSON pointer", and it says the function never raises, so `False` is the only safe answer for other types.
- Escape validation follows the existing `_RE_INVALID_ESCAPE` rule, so the two stay consistent.
