# Test review: is_valid (commit 9dd0c61)

No blockers.

Every behavior in plan/plan.md has a test:

- Non-string input returns False without raising: `IsValidTests.test_non_string_inputs_return_false` (tests.py:1177-1181), with None, 1, b'/a', ['/a'].
- The empty string is valid: `VALID` list, tests.py:1162.
- A leading "/" is required: `'foo'` and `'~0'` in `INVALID`, tests.py:1168.
- A lone trailing "~" is invalid: `'/a~'` in `INVALID` at tests.py:1168, asserted by `test_invalid_pointers`. This is the case the decide-step note calls a gap. It is covered, and `is_valid('/a~')` returns False when run.
- "~" followed by 0 or 1 is valid: `'/~0'`, `'/~1'`, `'/a~1b'`, `'/a~0b~1'` in `VALID`.
- "~" followed by another character is invalid: `'/a~2'`, `'/a~x'`, `'/~'` in `INVALID`.
- A trailing "~" in a later segment is invalid: `'/a/b~'` in `INVALID`.
- Agreement with the raising constructor: `test_agrees_with_constructor` (tests.py:1184-1192).
- Doctests in the docstring run through `load_tests`.

Result: `python3 -B -m unittest tests.IsValidTests -v` ran 4 tests, all OK.

Non-blocking observation (not a plan behavior): no test names `'/a~/b'` (a "~" followed by "/" mid-pointer). It returns False, and the general rule covers it. Adding it would be optional.
