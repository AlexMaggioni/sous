# Plan: add is_valid(pointer) to jsonpointer.py

Context: jsonpointer.py is a single module. Module-level functions (set_pointer, resolve_pointer) sit near the top, before the JsonPointerException class. tests.py imports from jsonpointer by name at the top (`from jsonpointer import resolve_pointer, ...`) and holds unittest classes (SpecificationTests, VerboseExceptionsTests, DocExampleTests, ...). jsonpointer-stubs/__init__.pyi is a type stub that lists the public API.

1. **Add the function to jsonpointer.py.**
   - File changed: `jsonpointer.py`. Place `is_valid(pointer)` after `resolve_pointer` and before `pairwise`.
   - Behavior: return True if `pointer` is a `str` and either `pointer == ""` or `pointer` starts with "/" and every "~" is followed by "0" or "1". Return False otherwise. Never raise.
   - Implementation: `return isinstance(pointer, str) and (pointer == '' or (pointer.startswith('/') and re.search(r'~(?![01])', pointer) is None))`. Avoid a nested-quantifier regex: `/` can split a string in many ways, so backtracking on failing input can blow up. The `~(?![01])` lookahead also catches a trailing `~`.
   - Include a short docstring with doctest examples (`is_valid('')` True, `is_valid('/a~0b')` True, `is_valid('/a~2')` False, `is_valid('a')` False). The module's doctests run via `load_tests`, so these examples execute.
   - Test: `python3 tests.py` runs the doctests for the new function. Also `python3 -c "import jsonpointer; print(jsonpointer.is_valid(None))"` should print False.

2. **Add unit tests to tests.py.**
   - File changed: `tests.py`. Add `is_valid` to the `from jsonpointer import ...` line. Add a new class `IsValidTests(unittest.TestCase)` before `VerboseExceptionsTests`.
   - Cases: "" True; "/" True; "/foo/bar" True; "/a~0b" and "/a~1b" True; "/~0~1" True; "~0" False (no leading slash); "a" False; "/a~" False (trailing tilde); "/a~2" False; "/a~" followed by "/" e.g. "/a~/b" False; "/~" False; non-string input (None, 1, b"/a") False and does not raise; a pointer with an empty segment "//" True.
   - Test: `python3 -m unittest tests.IsValidTests -v` passes, then `python3 tests.py` passes in full.

3. **Update the type stub.**
   - File changed: `jsonpointer-stubs/__init__.pyi`. Add `def is_valid(pointer: object) -> bool: ...` next to the other module-level function declarations, matching their style.
   - Test: `grep -n is_valid jsonpointer-stubs/__init__.pyi` shows the new line; `python3 -m mypy jsonpointer-stubs` if mypy is in requirements-dev.txt, otherwise skip and say so.

Open choice I made: `is_valid` returns False for non-str input, since the ticket says it never raises and the argument is documented as a string.
