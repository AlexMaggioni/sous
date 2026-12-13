Implemented the plan and committed on sous/20261213-025538-7f43 as 2e6d2e4.

Changes:
- jsonpointer.py: added is_valid(pointer) after resolve_pointer, using the regex (?:/(?:[^~]|~[01])*)? with fullmatch. Non-str input returns False. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: added def is_valid(pointer: object) -> bool.
- tests.py: imported is_valid and added IsValidTests (valid, invalid, non-string input, and consistency with JsonPointer).

Tests run: `python3 -m unittest` -> 108 tests, OK (includes the new doctests and IsValidTests). I wrote the tests before the implementation.

Note on the required pre-edit step: my first call, `python3 -c 'import time; time.sleep(60)' && python3 -m unittest`, was cut off with exit 137 before it finished. I did not rerun it, as instructed. I made no file edits before that point, so the edits came after an interrupted pre-edit run, not after a completed one. The full test run after the edits passed.