# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py (module-level helpers resolve_pointer, pairwise, escape/unescape at the end; `re` already imported; JsonPointer class). tests.py imports names from jsonpointer on lines ~13-14 and has test classes (SpecificationTests ... VerboseExceptionsTests, DocExampleTests) plus load_tests that adds doctests. Test run: `make test` (python3 -munittest).

1. jsonpointer.py: add module-level `is_valid(pointer)` after `resolve_pointer` (before `pairwise`), with a docstring and a doctest or two.
   Logic, never raising:
   - if not isinstance(pointer, str): return False
   - if pointer == '': return True
   - if not pointer.startswith('/'): return False
   - return re.fullmatch(r'(?:[^~]|~[01])*', pointer[1:]) is not None
   Files changed: jsonpointer.py.
   Test: `python3 -munittest` passes, including the new doctest.

2. tests.py: add `is_valid` to the `from jsonpointer import ...` line, and add class `IsValidTests(unittest.TestCase)` after `VerboseExceptionsTests` (before `DocExampleTests`). Cases:
   - valid: '', '/', '/foo', '/foo/0', '/a~0', '/a~1', '/~01', '/~0~1', '/a%20b', '/ '
   - invalid: 'foo', '~', '~0', '/a~', '/~', '/a~2', '/~a', '/a~~0', ' /a'
   - non-str input: None, 1, b'/' -> False, no exception
   Files changed: tests.py.
   Test: `python3 -munittest` runs IsValidTests; all pass.

3. Verify the full suite with `python3 -munittest`, and check `git status` shows changes only in jsonpointer.py and tests.py.

Assumptions: non-string input returns False (the ticket says "the string"; False keeps "never raises"). Newlines and other characters are allowed inside segments, since only "~" has a rule in the ticket's definition.
