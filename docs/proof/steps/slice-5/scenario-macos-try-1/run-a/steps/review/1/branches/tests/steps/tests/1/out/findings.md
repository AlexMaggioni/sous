# Test review of f380f29 (is_valid)

No blockers.

Every behavior in plan/plan.md has a test:

- Empty string is valid: `ValidityTests.test_empty_string_is_valid`.
- Valid pointers, including `/`, `/a~0b`, `/a~1b`, `/~01`, `/~10`, and `/ `: `test_valid_pointers`.
- Missing leading slash: `test_missing_leading_slash_is_invalid`.
- Bad tilde escape (`~2`, `~x`, `~/`): `test_bad_tilde_is_invalid`.
- Lone tilde at end (`/a~`, `/a~/`): `test_lone_tilde_at_end_is_invalid`. This is the case the decide step asked for, and it is already covered.
- Agreement with `JsonPointer`: `test_agrees_with_JsonPointer`.
- Non-str input returns False without raising (None, 1, bytes, list): `test_never_raises`.
- Doctests in `is_valid`: run by the `load_tests` hook in tests.py.

Checks run:
- `python3 -B -m unittest tests.ValidityTests -v`: 7 tests, OK.
- Probed `is_valid` directly: `'/a~'`, `'/a~/'`, `'/a/b~'`, `'/a~\n'` return False. `'/a~0\n'` returns True.

Note: an earlier `python3 -B tests.py ValidityTests` printed nothing, so I ran the suite through unittest instead.
