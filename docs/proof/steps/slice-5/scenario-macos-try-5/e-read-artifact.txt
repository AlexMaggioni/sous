# Plan: is_valid(pointer) for jsonpointer.py

1. jsonpointer.py: add module-level `is_valid(pointer)` near the end of the file (after `unescape`). Behavior:
   - Non-str input returns False (never raises).
   - "" returns True.
   - Otherwise the string must start with "/", and every "~" must be followed by "0" or "1". Use a compiled regex with the existing `re` import, e.g. `re.fullmatch(r'/(?:[^~]|~[01])*', pointer)`.
   - Wrap in try/except Exception returning False so it never raises.
2. tests.py: add `class IsValidTests(unittest.TestCase)` near WrongInputTests. Cases:
   - True: "", "/", "/foo", "/a/b/0", "/~0", "/~1", "/a~0b/c~1d".
   - False: "foo", "~0", "/a~", "/a~2", "/~", "/a~/b", "~".
   - Non-str (None, 1, b"/a", [], object()) returns False.
   - Import `is_valid` in the existing `from jsonpointer import ...` line.
   - Do not change existing tests.
3. jsonpointer-stubs/__init__.pyi: if it declares module-level functions, add `def is_valid(pointer: object) -> bool: ...`.
4. Run `python tests.py` (includes doctests). Confirm the new tests fail before the implementation, then pass after.
5. No commit unless the user asks.

Choices: non-str input returns False rather than raising, to satisfy "never raises". The check does not validate array index syntax, since the ticket defines validity only by the "/" and "~" rules.
