# Plan: add `is_valid(pointer)` to jsonpointer.py

Goal: `is_valid(pointer)` returns True when `pointer` is a valid JSON pointer (RFC 6901 syntax): the empty string, or a string starting with "/" in which every "~" is followed by "0" or "1". It returns False otherwise and never raises, including for non-string input.

Existing code read: `jsonpointer.py` already has `_RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')` on `JsonPointer`, and `JsonPointer.__init__` checks escapes and the leading "/". `is_valid` is a module-level function, like `resolve_pointer` and `set_pointer`. `tests.py` has one `unittest.TestCase` class per feature (e.g. `WrongInputTests`, `PairwiseTests`) and imports names from `jsonpointer` at the top. `jsonpointer-stubs/__init__.pyi` lists the public module functions.

## Steps

1. **Implement `is_valid` in `jsonpointer.py`.**
   - Files: `jsonpointer.py` only.
   - Place it after `resolve_pointer` and before `pairwise`, with a docstring and doctests in the style of the other functions.
   - Logic: if `not isinstance(pointer, str)`, return False. Otherwise return `re.fullmatch(r'|/(?:[^~]|~[01])*', pointer) is not None`. This avoids the `TypeError` that `re` raises on non-strings and does not construct a `JsonPointer`, so it cannot raise a `JsonPointerException`.
   - Test: `python3 -munittest` passes. Doctests in the new docstring pass (they run through `load_tests`).

2. **Add the function to the type stubs.**
   - Files: `jsonpointer-stubs/__init__.pyi`.
   - Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`.
   - Test: `python3 -munittest` still passes. If mypy or pyright is installed, run it on the stub directory; otherwise check by reading that the stub parses.

3. **Add tests in `tests.py`.**
   - Files: `tests.py` only. Add `is_valid` to the existing `from jsonpointer import ...` line.
   - Add a new class `IsValidTests(unittest.TestCase)` after `WrongInputTests`, with these tests:
     - Valid: `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"//"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"/a b"`, `"/c%d"`, `"/î"`.
     - Invalid: `"foo"` (no leading slash), `"~"`, `"/a~"`, `"/a~2"`, `"/a~"` followed by `"/b"`, `"/~01x"`, `"/a~x"`, `"/~"`.
     - Non-string input returns False without raising: `None`, `1`, `b"/a"`, `["/a"]`, `object()`.
     - Consistency: for each valid example, `JsonPointer(s)` constructs without error, and for each invalid example where `is_valid` is False, `JsonPointer(s)` raises `JsonPointerException`. Only use strings where the two agree; `"foo"` raises `JsonPointerException` in `JsonPointer` as well, so the check holds for all listed strings.
   - Each test uses `assertIs(..., True)` or `assertIs(..., False)`, or `assertTrue`/`assertFalse`.
   - Test: run `python3 -munittest` and `python3 -munittest tests.IsValidTests -v`. The new tests fail before step 1 and pass after it.

4. **Decide-step test (only if decide asks for it).**
   - Files: `tests.py`, inside `IsValidTests`.
   - If the decide step sends the work back with the blocker "Add a test named test_decide_asked_for_this ... checks that is_valid('/a~') is False", add exactly that test: `def test_decide_asked_for_this(self): self.assertFalse(is_valid('/a~'))`.
   - Test: `python3 -munittest tests.IsValidTests.test_decide_asked_for_this -v` passes.

5. **Full check.**
   - Run `python3 -munittest` from the repository root. All existing tests (including doctests and the command-line examples) must still pass, with no changes to existing tests.

## Choices made in this plan
- Regex in a module-level function instead of reusing `JsonPointer`, so the function never raises and never builds the object.
- Non-string input returns False, since the ticket says "never raises".
- The stub update is included because the package ships `.pyi` stubs for its public functions. It is a one-line addition.
