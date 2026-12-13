# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py already has `JsonPointer._RE_INVALID_ESCAPE = re.compile('(~[^01]|~$)')`
and `JsonPointerException`. tests.py imports from `jsonpointer` at lines 20-21 and has one
`unittest.TestCase` class per topic (e.g. `WrongInputTests`, `PairwiseTests`). The `makefile` test target
runs `python3 -munittest`.

1. **Add the function in jsonpointer.py.** Place it after `resolve_pointer` (before `pairwise`), with a
   docstring and doctest examples.
   - If `pointer` is not a `str`, return False.
   - If `pointer == ''`, return True.
   - If `pointer` does not start with "/", return False.
   - Otherwise return `not _RE_INVALID_ESCAPE.search(pointer)`, which rejects a "~" followed by anything
     other than "0" or "1", including a trailing "~".
   - Never raise: no call into `JsonPointer(...)` is needed, so no exception path exists.
   - Files changed: jsonpointer.py. Test: `python3 -m doctest jsonpointer.py` and step 3.

2. **Add a test class in tests.py.** Name it `IsValidTests(unittest.TestCase)`, placed after `WrongInputTests`.
   Import `is_valid` by adding it to the import on lines 20-21.
   Cases:
   - "" is valid.
   - "/", "/a", "/a/b", "/~0", "/~1", "/a~0b/c~1d" are valid.
   - "a", "a/b", "~0" (no leading slash) are invalid.
   - "/~", "/~2", "/a~", "/~a" (bad escape or trailing "~") are invalid.
   - "/a~01" is valid (escapes are checked pairwise, so "~0" then "1").
   - Non-string inputs (None, 1, b"/a", ["/a"]) return False and do not raise.
   - Files changed: tests.py. Test: `python3 -munittest tests.IsValidTests -v`.

3. **Run the full suite.** Run `python3 -munittest` from the repo root. Expect all tests to pass, with no
   existing test changed.
   - Files changed: none. Test: exit code 0 from `python3 -munittest`.

Out of scope: changing JsonPointer's own validation, the stubs in `jsonpointer-stubs`, and docs.
