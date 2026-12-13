# Plan: add is_valid(pointer) to jsonpointer.py

## Context read
- `jsonpointer.py`: module-level functions `set_pointer`, `resolve_pointer`, `pairwise` sit before `JsonPointerException`. `JsonPointer._RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')` already encodes the escape rule. `re` is already imported.
- `tests.py`: unittest classes (`SpecificationTests`, `ComparisonTests`, `WrongInputTests`, ...). Imports from `jsonpointer` are on lines 19-22. Run via `load_tests`, which also runs doctests from `jsonpointer`. Run with `python tests.py` or `python -m unittest tests`.
- `jsonpointer-stubs/__init__.pyi`: typed stub listing every public function. A new public function must be added here too.

## Steps

1. **Add the validator to `jsonpointer.py`.**
   - Files: `jsonpointer.py`.
   - Add a module-level `is_valid(pointer)` after `resolve_pointer` (before `pairwise`). Use a compiled pattern `_RE_VALID_POINTER = re.compile(r'(?:/(?:[^~]|~[01])*)?')` and return `isinstance(pointer, str) and _RE_VALID_POINTER.fullmatch(pointer) is not None`.
   - Non-str input returns False, so the function never raises for any argument.
   - Add a short docstring with two doctest examples (`is_valid('') -> True`, `is_valid('/a~2') -> False`). Doctests run through `load_tests`.
   - Test: `python -c "import jsonpointer as j; print(j.is_valid(''), j.is_valid('/'), j.is_valid('/a~1b'), j.is_valid('a'), j.is_valid('/~2'), j.is_valid(None))"` prints `True True True False False False`. Then `python tests.py`.

2. **Add tests to `tests.py`.**
   - Files: `tests.py`.
   - Add `is_valid` to the `from jsonpointer import ...` line.
   - Add a new class `IsValidTests(unittest.TestCase)` before `DocExampleTests` (or before `load_tests`). Cases:
     - valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~01'`, `'//'`, `'/ '`, `'/c%d'`.
     - invalid: `'foo'`, `'~0'`, `'/~'`, `'/~2'`, `'/a~'`, `'/a~x'`, `'/~/'`, `'/a/b~'`.
     - non-str inputs return False without raising: `None`, `0`, `b'/foo'`, `['/foo']`, `object()`.
     - Consistency check: for each valid string, `JsonPointer(s)` constructs without error. For each invalid string, `JsonPointer(s)` raises `JsonPointerException`, but only for strings that start with `/` or are non-empty. Keep this check to the cases above.
   - Test: `python tests.py IsValidTests -v` shows all new tests passing. Then `python tests.py` runs the full suite green.

3. **Update the type stub `jsonpointer-stubs/__init__.pyi`.**
   - Files: `jsonpointer-stubs/__init__.pyi`.
   - Add `def is_valid(pointer: object) -> bool: ...` after the `resolve_pointer` line.
   - Test: `python -m mypy jsonpointer-stubs` if mypy is installed (skip and say so otherwise). Otherwise check by reading the file.

## Out of scope
- No change to `JsonPointer.__init__` or its error behavior.
- No README or doc changes. The ticket does not ask for them.

## Assumptions
- "Valid" means the RFC 6901 grammar as the ticket states it. A string with a `/` but no leading `/` is invalid. Escape checks stop at the `~` rule, as the ticket defines it.
- Non-string input counts as "not a valid JSON pointer" and returns False.
