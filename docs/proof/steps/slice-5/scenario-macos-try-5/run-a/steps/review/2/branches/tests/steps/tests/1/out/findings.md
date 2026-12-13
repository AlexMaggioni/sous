# Test review: is_valid(pointer)

Scope: the last commit on this branch (96cc806) adds only `.sous` files and no tests. The tests for `is_valid` are uncommitted in the implement worktree (`sous/20261212-193621-296a`, `tests.py` lines 1160-1192). This review covers those tests.

Every behavior the plan names has a test:

- Valid pointers: `tests.py:1162`
- Invalid pointers: `tests.py:1168`
- Non-string input returns False: `tests.py:1174`
- Agreement with `JsonPointer` on the escape rule: `tests.py:1179`

No blockers.

Missing tests, none of which blocks the ticket (not blockers):

1. `'/a/~'` (a bad `~` in a later segment). Only `'/a~'` and `'/a~/b'` are tested. Line 1168.
2. `'/~01'` (a valid `~0` followed by a literal `1`). This is the boundary case for `~[01]`. It is not in the valid list at line 1163.
3. "Never raises" is checked only for the five non-string types at line 1174. Nothing checks that a `str` input never raises, for example a very long pointer or a `str` subclass.
4. `test_decide_asked_for_this` (line 1190) repeats the `'/a~'` case already in `test_invalid_pointers`. It adds no behavior coverage.

Not covered, and not a test gap: the stub line in `jsonpointer-stubs/__init__.pyi` has no runtime test. The plan's optional mypy check is not shown as run.
