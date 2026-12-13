Implemented is_valid(pointer) per plan.md and committed as 917b6f8 on sous/20261212-194051-3457.

Changes:
- jsonpointer.py: is_valid after resolve_pointer. Non-str input returns False. Otherwise it uses a precompiled regex `(/([^~]|~[01])*)?` with fullmatch. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: `def is_valid(pointer: Any) -> bool: ...`
- tests.py: is_valid added to the import. New IsValidTests class with valid cases, invalid cases, non-str inputs (None, int, bytes, list, dict, JsonPointer), and a check that agrees with JsonPointer's parser.

Tests run:
- `python3 -m unittest tests.IsValidTests -v`: 4 tests, OK.
- `python3 -m unittest`: 108 tests, OK.
- Stub parses with ast.

The required pre-change `python3 -c 'import time; time.sleep(60)' && python3 -m unittest` call was run before any edit, but it was cut off (exit 137). I did not rerun it, as instructed. The full suite was run after the edits and passes.