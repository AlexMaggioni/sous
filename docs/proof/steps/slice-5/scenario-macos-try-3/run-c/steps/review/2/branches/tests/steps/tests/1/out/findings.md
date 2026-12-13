# Test review: is_valid (commits f90e43e, 556d857)

Missing test:

- Behavior not covered: an invalid "~" directly before a valid escape, such as "/~~0", must return False. The plan says every "~" must be followed by "0" or "1". No test in `IsValidTests` (tests.py:1071-1090) checks this case. A check that only asks whether some "~0" or "~1" appears in the string would accept "/~~0" and no test would catch it. Suggested test: `self.assertIs(is_valid('/~~0'), False)`, placed in `test_invalid_pointers` or with the trailing-tilde test.

Everything else in the plan is covered: the empty string, the leading-slash rule, valid and invalid escapes, a trailing "~", "//" as a valid pointer, non-string input (None, 1, bytes, list) returning False without raising, and the docstring doctests run through `load_tests`. The stub line `jsonpointer-stubs/__init__.pyi:24` exists but no test checks it; that is a type declaration, not a behavior, so it is not counted as a missing test.
