# Plan: add `is_valid(pointer)` to jsonpointer.py

## Context read

- `jsonpointer.py` has module-level helpers `set_pointer`, `resolve_pointer`, `pairwise`, plus `escape` and `unescape` at the end of the file. There is no existing validity check. `JsonPointer.__init__` validates with `_RE_INVALID_ESCAPE = '(~[^01]|~$)'` and raises `JsonPointerException` for a missing leading `/`. That is stricter than the ticket in one way (it raises) and has no non-raising wrapper.
- `tests.py` holds one `unittest.TestCase` subclass per topic (`SpecificationTests`, `WrongInputTests`, `PairwiseTests`, ...). It imports names from `jsonpointer` at the top (line 17-19). `load_tests` adds the doctests from `jsonpointer`.
- Repo has no existing `.sous/out/.../plan.1` directory; the plan file is created here.

## Behavior to implement

`is_valid(pointer)` returns True when:
- `pointer == ""`, or
- `pointer` starts with `/` and every `~` in it is followed by `0` or `1`.

It returns False otherwise, including for non-string input. It never raises, so every check runs inside the function with no reliance on exceptions from `JsonPointer`.

Edge decisions (state these in the docstring and tests):
- Non-string input (`None`, `1`, `b"/a"`, a list) returns False. Use `isinstance(pointer, str)`; do not call `str()` on it.
- `"/"` is valid (one empty member name, per RFC 6901).
- `"~"` and `"/~"` are invalid. A trailing `~` is not followed by `0` or `1`.
- `"/a~2"` and `"/~a"` are invalid.
- `"/~01"` is valid (`~0` then `1`), and `"/~10"` is valid. Both are correct under RFC 6901.
- A string not starting with `/` (for example `"a"`, `"~0"`) is invalid, even when its `~` escapes are well-formed.
- Characters other than `~` and `/` are not checked. Anything after the leading `/` is allowed.

## Steps

1. **Implement `is_valid` in `jsonpointer.py`.**
   - File changed: `jsonpointer.py`. Add the function after `resolve_pointer` (before `pairwise`), or next to `escape`/`unescape` at the end of the module. Recommend after `resolve_pointer`, because it is the public entry point beside the other module-level helpers.
   - Implementation: `if not isinstance(pointer, str): return False`; `if pointer == '': return True`; `return pointer.startswith('/') and re.fullmatch(r'/(?:[^~]|~[01])*', pointer) is not None`. The `re` module is already imported. Use `fullmatch` with an explicit `/` prefix. This avoids a `try/except` and never raises for str input. For a str subclass whose `startswith` or `fullmatch` raises, the behavior is unspecified; ignore that case.
   - Add a docstring with examples. The module already runs doctests via `load_tests`, so the examples are checked too. Keep them to the cases listed above.
   - Test: `python3 -m unittest` passes, including the new doctests from `jsonpointer`.

2. **Add a `ValidityTests` class to `tests.py`.**
   - File changed: `tests.py`. Add a new `class IsValidTests(unittest.TestCase)` after `WrongInputTests` (around line 355). Add `is_valid` to the `from jsonpointer import ...` line at the top (lines 17-19).
   - Test cases, each as one test method or a `subTest` loop:
     - Valid: `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~01"`, `"/~10"`, `"/ "`, `"//"`.
     - Invalid: `"a"`, `"foo/bar"`, `"~0"`, `"~"`, `"/~"`, `"/a~"`, `"/~2"`, `"/~a"`, `"/a~/b"`, `"/a~~b"`.
     - Non-string input returns False without raising: `None`, `0`, `1.5`, `b"/a"`, `["/a"]`, `{}`.
     - Consistency with `JsonPointer`: for each valid string, `JsonPointer(s)` constructs without error; for each invalid string from the list above that starts with `/` or is empty, `JsonPointer` raises. Keep this to the strings the class already rejects, so the test shows that `is_valid` agrees with the constructor's escape check.
   - Test: `python3 -m unittest tests.IsValidTests -v` passes. Run the full `python3 -m unittest` to confirm nothing else broke.

3. **Check the docs and the README.**
   - Files read, not changed: `README.md`, `doc/` (for a list of public functions). If `doc/api.rst` or similar lists module functions with autodoc, add `is_valid` there. If the docs use an explicit list, add a one-line entry. Test: `make -C doc html` if a makefile target exists; otherwise skip and note it in the final message.
   - This step is optional. Skip it if the docs use autodoc with no explicit list.

## Verification

- `python3 -m unittest` runs the full suite with no failures.
- `python3 -m doctest -v jsonpointer.py` passes for the new docstring examples.
- `git diff --stat` shows only `jsonpointer.py`, `tests.py`, and (if step 3 applies) a doc file.

## Notes for the implement step

- Per the run's check, run `python3 -c 'import time; time.sleep(60)' && python3 -m unittest` in the foreground before any file is changed, and wait for it to end.
- Do not run the command again if it was cut off.
