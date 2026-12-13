# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py (JsonPointer class, escape/unescape helpers at the end of the module, module-level resolve_pointer/set_pointer wrappers, `re` already imported). tests.py uses unittest classes (SpecificationTests ... DocExampleTests) and `load_tests` at the bottom; run with `python3 -munittest` (makefile `test` target).

1. **jsonpointer.py: add `is_valid(pointer)`** after the module-level `resolve_pointer` wrapper (near the other public functions).
   - Return False if `pointer` is not a `str` (never raise).
   - Return True if `pointer == ''`.
   - Otherwise return True iff the string matches the regex `/([^~]|~[01])*` in full, via `re.fullmatch` (so a trailing newline does not slip through `$`-style matching, and `~` not followed by 0/1 fails).
   - Add a short docstring with a doctest-style example (e.g. `is_valid('/a~1b')` True, `is_valid('/a~')` False, `is_valid('a')` False) so the existing doctest suite (`load_tests` adds `DocTestSuite(jsonpointer)`) also exercises it.
   - Test: `python3 -munittest` passes; doctests run.
   - Do not change JsonPointer or its existing behaviour.

2. **tests.py: add `class IsValidTests(unittest.TestCase)`** placed before `DocExampleTests`/`load_tests`, importing `is_valid` via the existing `from jsonpointer import ...` line.
   Cases:
   - Valid: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~0~1'`, `'//'`, `'/ '`, `'/\xee'`.
   - Invalid: `'foo'`, `'~0'`, `'/a~'`, `'/a~2'`, `'/a~a'`, `'/~'`, `'/a/b~'`, `'/a\n'` is not an issue (newline is an ordinary char, so expect True there; include it as a True case to document it), `'/a~/b'`.
   - Never raises: `None`, `1`, `b'/a'`, `['/a']` all return False (assertIs False).
   - Consistency: for each valid case, `JsonPointer(p)` constructs without error; for each invalid case with a `~` problem, `JsonPointer(p)` raises JsonPointerException (checks is_valid agrees with the class's escape validation on these inputs).
   - Test: `python3 -munittest tests` / `python3 -munittest` passes.

3. **Decide-step check (conditional):** if decide asks for `test_decide_asked_for_this` (checks `is_valid('/a~') is False`), add it to `IsValidTests` in tests.py. Otherwise do not add it.

Files changed: jsonpointer.py (step 1), tests.py (steps 2 and 3 if requested). No other files.
