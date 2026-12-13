# Test review: is_valid() (commit 6b55431)

No blockers.

Checked: `PYTHONPATH=. python3 -m unittest tests` runs 108 tests, OK. `load_tests` adds `doctest.DocTestSuite(jsonpointer)`, so the docstring examples run too.

Plan behaviors and where they are covered:
- Empty string is valid: `test_valid`.
- Starts with "/" required (`foo`, `a/b`, ` /a`): `test_invalid`.
- `~` must be followed by 0 or 1 (`/a~`, `/~`, `/a~2`, `/a~a`, `/a/b~`, `/a~/b`, `~0`): `test_invalid`.
- `~0` and `~1` valid mid-string: `test_valid`.
- Newline is an ordinary character (`/a\n` valid): `test_valid`.
- Non-str input returns False without raising (None, int, bytes, list, dict, object): `test_never_raises`.
- Agreement with JsonPointer's escape validation: `test_agrees_with_jsonpointer`.
- Doctests: run through `load_tests`.

Gaps (nit, not blockers):
- An escape followed by a digit is not tested, e.g. `/a~10` and `/~00`. Both return True, which is correct, since `~1` then `0`, and `~0` then `0`. The mid-string `~0b` case does not cover this.
- Tests for the "never raises" rule cover non-str inputs only. No test checks a str subclass.
