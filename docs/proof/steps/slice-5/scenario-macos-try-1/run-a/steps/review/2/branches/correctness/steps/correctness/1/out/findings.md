# Correctness review of f380f29

No blockers.

Checked:
- `jsonpointer.py:128-162` `is_valid`: returns False for non-str, True for "", False when the string does not start with "/", and otherwise `JsonPointer._RE_INVALID_ESCAPE.search(pointer) is None`. The pattern `(~[^01]|~$)` rejects a lone trailing `~`, so `/a~` and `/a~/` are False.
- Probed `'/a~\n'` (False), `'/a~1\n'` (True), `'/~'` (False), `'//'` (True): `is_valid` agrees with `JsonPointer(...)` construction in every case.
- `tests.py:354-392` `ValidityTests` covers the plan's cases, including `test_lone_tilde_at_end_is_invalid` (`/a~`, `/a~/`) and `test_agrees_with_JsonPointer`.
- `python3 -m unittest` runs 111 tests, all pass.
- `jsonpointer-stubs/__init__.pyi:24` adds the stub line.
