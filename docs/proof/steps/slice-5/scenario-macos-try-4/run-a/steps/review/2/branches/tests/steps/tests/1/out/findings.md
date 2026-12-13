# Test review: is_valid (commits 0e11415, 049f721)

Blockers, each a behavior of the plan that no test covers. Both are checked against the current code: `is_valid('/~0~')` and `is_valid('/a~/b')` both return False, which is what the spec requires, so the gaps are in the tests, not the code.

1. **A bad tilde after a valid escape is not tested.** The plan requires every `~` to be followed by `0` or `1`. The tests only check a bad `~` in the first position (`tests.py:1174-1177`, `/a~`, `/a~2`, `/a~x`, `~`). `is_valid('/~0~')` is never asserted to be False. An implementation that checks only the first `~` would pass every test. Add `/~0~` (or `/a~0b~`) to the invalid list in `test_bad_tilde_escape_is_invalid` at `tests.py:1175`.

2. **A tilde followed by `/` is not tested.** `/a~/b` is a bad escape, since `/` is neither `0` nor `1`. No test covers this case, and it is the most likely real-world mistake (a path segment that ends with `~`). Add `/a~/b` to the invalid list at `tests.py:1175`.

Everything else in the plan has a test: empty string (`tests.py:1161`), the valid list (`tests.py:1165`), the missing leading slash (`tests.py:1170`), the non-string inputs that must not raise (`tests.py:1183`), and the trailing tilde (`/a~` at `tests.py:1175`).

Not blockers: the doctests in `jsonpointer.py` and the import line in `tests.py` are not behaviors of the plan.
