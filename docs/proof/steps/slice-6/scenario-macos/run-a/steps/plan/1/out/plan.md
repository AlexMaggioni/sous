# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py defines the module-level helpers set_pointer, resolve_pointer, escape, unescape (lines 53-447). tests.py uses unittest classes and imports names from jsonpointer at lines 19-22. No existing name is_valid.

## Step 1. Implement is_valid in jsonpointer.py
- File changed: jsonpointer.py. Add a module-level function at the end of the file, after unescape().
- Behavior: return False for any non-str input. Return True for "". For a non-empty str, return True only if it starts with "/" and every "~" is followed by "0" or "1".
- Approach: compiled regex `(?:/(?:[^~]|~[01])*)?` tested with re.fullmatch, so a trailing newline does not pass. The function never raises: it checks isinstance, then runs a regex match on a str.
- Test: covered by step 2. `python3 -munittest` must pass.

## Step 2. Add tests to tests.py
- File changed: tests.py. Add `is_valid` to the import from jsonpointer (lines 19-22). Add class `IsValidTests(unittest.TestCase)` after DefaultDictTests.
- Tests:
  - Valid: "", "/", "/foo", "/foo/0", "/a~0b", "/a~1b", "/~01", "//".
  - Invalid: "foo" (no leading slash), "/a~" (tilde at end), "/a~2", "/~", "/a~x", "~0", "/a\n" (trailing newline).
  - Non-str input never raises and returns False: None, 0, b"/foo", [], {}, object().
  - Test `test_decide_asked_for_this` (is_valid('/a~') is False) is added only when decide sends the work back. Entry 1 of decide does, so the implement step adds it.
- Test: `python3 -munittest tests.IsValidTests -v` runs the new class alone; `python3 -munittest` runs everything.

## Step 3. Verify
- Run `python3 -munittest`; all tests must pass, including the doctests loaded in load_tests.
- `git diff --stat` must show changes only in jsonpointer.py and tests.py.
