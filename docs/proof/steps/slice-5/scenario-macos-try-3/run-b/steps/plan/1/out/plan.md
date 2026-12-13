# Plan: add is_valid(pointer) to jsonpointer.py

## What the code looks like now

- `jsonpointer.py` has module-level functions `set_pointer`, `resolve_pointer`, `pairwise`, `escape`, `unescape`, and the `JsonPointer` class.
- `JsonPointer._RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')` already rejects a bare `~` and `~` followed by anything other than `0` or `1`. It is a class attribute and the constructor raises on it, so `is_valid` must not reuse the constructor (it must never raise).
- `tests.py` is a set of `unittest.TestCase` classes, one per area. It imports names from `jsonpointer` at the top (`resolve_pointer, EndOfList, JsonPointerException, JsonPointer, set_pointer`). `load_tests` adds the doctests of `jsonpointer` and `doc/tutorial.rst`.
- `python3 -munittest` is the test command (`makefile`, target `test`).

## Decisions

- Validity rule: a valid pointer is `""`, or a string that starts with `/` and where each `~` is followed by `0` or `1`. `/` alone is valid (it names the empty member). `//` is valid.
- Match with `re.fullmatch` and the pattern `/([^~/]|~[01])*` plus the empty-string case. Do not use `$`, because `$` also matches before a trailing newline, and `"/a\n"` must be valid.
- Non-`str` input (None, bytes, int, list) returns `False`. Nothing in the function raises, so no `try` is needed for the type check.
- Place the function after `resolve_pointer` and before `pairwise`, at module level, with a docstring that gives the rule and a short doctest.
- Do not change `JsonPointer` or its constructor. The ticket asks for a new function only.

## Steps

1. **Implement `is_valid` in `jsonpointer.py`.**
   - Files changed: `jsonpointer.py` only.
   - Add a module-level `_VALID_POINTER_RE = re.compile(r'(/([^~/]|~[01])*)?')` next to `_nothing`, or inline it. Define `is_valid(pointer)`:
     - If `not isinstance(pointer, str)`, return `False`.
     - Return `_VALID_POINTER_RE.fullmatch(pointer) is not None`.
   - Docstring with the rule and a doctest: `is_valid('')` is True, `is_valid('/a~1b')` is True, `is_valid('/a~2')` is False, `is_valid('a')` is False.
   - Test: `python3 -m unittest` passes, including the existing doctests (the `DocTestSuite(jsonpointer)` run picks up the new doctest).

2. **Add tests for `is_valid` in `tests.py`.**
   - Files changed: `tests.py` only.
   - Import `is_valid` in the existing `from jsonpointer import ...` line.
   - Add a class `IsValidTests(unittest.TestCase)` before `load_tests` (after `DocExampleTests`) with these tests:
     - `test_valid_pointers`: `''`, `'/'`, `'//'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~01'`, `'/a b'`, `'/a\n'`, and the unicode member `'/\xee'`. Each is True.
     - `test_invalid_pointers`: `'foo'` (no leading slash), `'~0'`, `'/~'`, `'/a~'`, `'/~2'`, `'/a~x'`, `'/~a/b'`, `'a/b'`. Each is False.
     - `test_non_string_input_returns_false`: `None`, `b'/a'`, `1`, `['/a']`, `{}`. Each is False, and the call does not raise.
     - `test_never_raises_on_odd_strings`: a loop over a few strings with many `~` and `/` characters, for example `'/' + '~0' * 1000`, and `'~' * 3`. Assert the result is a bool.
   - Test: `python3 -m unittest tests.IsValidTests -v` passes. Then `python3 -m unittest` passes for the full suite.

3. **Check agreement with the parser.**
   - Files changed: none, this is a check.
   - For each string in the valid list of step 2, `JsonPointer(s)` must not raise. For each string in the invalid list whose failure is a bad escape or a missing leading slash, `JsonPointer(s)` must raise. Run this as a short script in the shell, not added to the repo.
   - Test: the script exits 0. If the invalid list includes a string the constructor accepts, say so in the report, since that is a difference between the two rules, and do not change the constructor.

4. **Run the full suite.**
   - Command: `python3 -munittest`.
   - Expected: no failures or errors. Report the output.

## Out of scope

- No change to `JsonPointer`, `resolve_pointer`, the CLI, or the docs.
- No README or doc entry for `is_valid`, unless the reviewer asks for one.
