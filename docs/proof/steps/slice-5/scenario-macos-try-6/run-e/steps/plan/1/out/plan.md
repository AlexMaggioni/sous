# Plan: add is_valid(pointer)

1. In `jsonpointer.py`, add a module-level function `is_valid(pointer)` after `unescape()` at the end of the file.
2. Behavior:
   - Return False if the input is not a `str`.
   - Return True for the empty string `""`.
   - Otherwise return True only if the string starts with `/` and every `~` is followed by `0` or `1`. Check this with a regex such as `re.fullmatch(r'(/([^~]|~[01])*)*', pointer)`, or with an equivalent loop.
   - Wrap the body in `try/except Exception` and return False, so the function never raises.
3. In `tests.py`, add a class `IsValidTests(unittest.TestCase)` and import `is_valid` from `jsonpointer` in the existing import line. Place the class before the `load_tests` function.
4. Test cases:
   - True: `""`, `"/"`, `"/a/b"`, `"/a~0b"`, `"/a~1b"`, `"/a~0/~1"`, `"/foo/0"`.
   - False: `"a"`, `"~0"`, `"~1"`, `"/a~"`, `"/~"`, `"/a~2"`, `"/a~x"`.
   - False for non-string input: `None`, `1`, `["/a"]`, `b"/a"`.
   - Never raises: assert that a non-string input returns False without an exception.
5. Run `python3 -munittest` (the `make test` target) and confirm all tests pass, including the new class.
6. Commit only if the user asks. Keep the diff limited to `jsonpointer.py` and `tests.py`.

Assumptions:
- "Starts with /" and "every ~ followed by 0 or 1" are the only rules. No other validation is required.
- Non-string input returns False, since the ticket says "the string".
