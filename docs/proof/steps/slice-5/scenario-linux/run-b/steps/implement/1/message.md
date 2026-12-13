Implemented is_valid(pointer) and committed on this branch as 996a576.

Changes:
- jsonpointer.py: is_valid placed after resolve_pointer. Returns False for non-str; otherwise re.fullmatch(r'(?:/(?:[^~]|~[01])*)?'). Docstring has doctests.
- tests.py: new class IsValidTests (valid, invalid strings, non-strings, consistency with JsonPointer), and is_valid added to the jsonpointer import.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool. Beyond the ticket, per plan step 2; drop it if a minimal diff is preferred.

Tests run:
- python3 -m unittest tests.IsValidTests -v: 4 tests OK.
- python3 -m unittest (full suite, 108 tests incl. doctests): OK, both before and after the stub edit.
- git diff --check: clean.
- ast.parse of the stub: OK.

Note: the required pre-change command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" was run once in the foreground before any edit. The call was cut off with exit 137 before it finished, so I did not rerun it, as the ticket says.