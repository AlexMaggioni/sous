# Test review of f380f29 (is_valid)

No blockers.

Every behavior in plan/plan.md has a test:

- Empty string is valid: `ValidityTests.test_empty_string_is_valid` (tests.py:359).
- Valid pointers, including `~0` and `~1` escapes and a trailing space: `test_valid_pointers` (tests.py:362).
- Missing leading slash is invalid: `test_missing_leading_slash_is_invalid` (tests.py:366).
- Bad `~` escape is invalid: `test_bad_tilde_is_invalid` (tests.py:370).
- Lone `~` at the end is invalid: `test_lone_tilde_at_end_is_invalid` (tests.py:374).
- Agreement with `JsonPointer`: `test_agrees_with_JsonPointer` (tests.py:378).
- Never raises on non-str input: `test_never_raises` (tests.py:387).
- Doctests in `is_valid` (jsonpointer.py:125-154) cover the plan's doctest examples.

Nits, not in the plan and not blockers:

- A pointer ending in `~` followed by a newline, such as `'/a~\n'`, is not tested. The regex `~$` matches before a trailing newline, so the function returns False, but no test pins that.
- The trailing `/a~0` and `/a~1` cases appear only in doctests, not in `VALID`.
