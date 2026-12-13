# Plan: add is_valid(pointer) to jsonpointer.py

## Context from the code

- `jsonpointer.py` defines the module-level functions `set_pointer`, `resolve_pointer` and `pairwise`, then the classes `JsonPointerException` and `JsonPointer`, then the helpers `escape` and `unescape`.
- `JsonPointer.__init__` rejects invalid escapes with `_RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')`, and rejects a non-empty pointer that does not start with `/`. So the function can reuse the same rule set, but it must not raise, so it cannot call the constructor without catching exceptions.
- `tests.py` has one `unittest.TestCase` subclass per topic (for example `PairwiseTests`, `ToLastTests`, `WrongInputTests`) and imports names from `jsonpointer` at the top (`from jsonpointer import resolve_pointer, ...`). The file ends with `load_tests` at line ~1160.

## Steps

1. **Add `is_valid` to `jsonpointer.py`.**
   - File changed: `jsonpointer.py`. Place the function after `resolve_pointer` and before `pairwise`, as a module-level function next to the other public helpers.
   - Behavior: `is_valid(pointer)` returns `True` for `""`, and for a string that starts with `/` where every `~` is followed by `0` or `1`. It returns `False` otherwise.
   - Implementation: a non-string argument returns `False`. Use one regex, for example `re.fullmatch(r'(/([^~]|~[01])*)?', pointer)`. This accepts the empty string and any string starting with `/` whose tildes are all valid. It matches the RFC 6901 grammar and does not use the constructor, so it cannot raise. Check `isinstance(pointer, str)` first, so that `None`, bytes or ints return `False` without an exception.
   - Add a docstring with two or three doctest examples (`is_valid('')`, `is_valid('/a~1b')`, `is_valid('/a~2')`). The existing doctests run through `DocExampleTests`, so these also run in the suite.
   - Test: `python3 -m unittest` passes, and `python3 -m doctest jsonpointer.py` passes.

2. **Add tests to `tests.py`.**
   - File changed: `tests.py`. Import `is_valid` in the existing `from jsonpointer import ...` block. Add a new class `IsValidTests(unittest.TestCase)` placed after `PairwiseTests` (line ~356), so it sits with the other small helper tests.
   - Test cases:
     - Valid: `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"//"` (empty segments are valid), `"/a b"`, `"/c%d"`.
     - Invalid: `"foo"` (no leading slash), `"~0"`, `"/a~"` (tilde at end), `"/a~2"`, `"/a~x"`, `"/a~/b"`.
     - Non-strings return `False` without raising: `None`, `1`, `b"/a"`, `["/a"]`.
     - Consistency with the constructor: for each case in the lists above, `is_valid(p)` equals whether `JsonPointer(p)` succeeds. Check it with `try/except JsonPointerException`. This covers the leading-slash rule as well, because `JsonPointer('foo')` raises.
   - Test: `python3 -m unittest tests.IsValidTests -v` shows every case passing. Then run `python3 -m unittest` for the full suite.

3. **Check the result.**
   - Run `python3 -m unittest` and `python3 -m doctest jsonpointer.py`. Both must pass.
   - Run `git diff --stat`. Only `jsonpointer.py` and `tests.py` should change.

## Assumptions

- "Valid JSON pointer" means the RFC 6901 grammar for the string form. The ticket defines it that way, so no extra rules (such as the array-index rules in `get_part`) apply.
- The ticket asks only for `is_valid` and its tests. No README or doc change is planned.
