# Test review: is_valid(pointer)

Every behavior in plan/plan.md is covered by a test. One case is thin:

- jsonpointer.py, is_valid, the rule "every `~` is followed by `0` or `1`", is tested in tests.py `IsValidTests.test_valid_pointers` and `test_invalid_pointers` only with a single bad `~` at the start, middle-without-prior-escape (`/x~a`, `/~/a`), or end of the string. No test has a valid escape before an invalid one, such as `/~0~2` or `/a~1/~`. The regex handles these, but no test would catch a change that only checked the first `~`.
  Why it matters: this is the core rule of the ticket. It is a gap in coverage, not a known bug. It is a nit-level gap, not a blocker of the implementation.

Covered without gaps:
- Empty string is valid (`''`).
- A bare `/` is valid.
- A leading `/` is required (`'foo'`, `'~0'`).
- Valid escapes `~0` and `~1` in any position (`/~0`, `/~1`, `/a~1b/~0c`, `/~01`).
- Trailing `~` (`/~`, `/a~`) is invalid.
- Invalid escapes `~2` and `~a` are invalid (`/~2`, `/x~a`).
- Non-str input returns False without raising (None, 1, bytes, list, dict, list of str).
- Doctests in the docstring (run through load_tests).

Not covered, not in the plan: a str subclass input. The plan does not state a behavior for it.

No blockers.
