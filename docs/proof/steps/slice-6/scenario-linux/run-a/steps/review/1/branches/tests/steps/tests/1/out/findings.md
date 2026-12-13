# Test review: is_valid (commit f15affa)

Every behavior in plan/plan.md is covered by a test in tests.py:IsValidTests:

- Valid pointers (plan step 3): '', '/', '/foo', '/foo/bar', '/a~0', '/a~1', '/~01', '/a/b//c', '/ ', '/a\n' -> test_valid.
- Invalid pointers (plan step 3): '/a~', '/a~2', '/a~~0', '~0', 'foo', '/a~x', '~', ' /a' -> test_invalid.
- Non-strings return False (plan step 1): None, 0, b'/a', ['/a'], object() -> test_non_strings_return_false.
- "Never raises" for the non-string path: covered by test_non_strings_return_false.
- Fast rejection of nested-quantifier backtracking (implement deviation): test_long_invalid_input_is_fast.
- Doctests in jsonpointer.py run through load_tests.

Gaps:

- Missing test_decide_asked_for_this (decide step, entry 1): no test named test_decide_asked_for_this exists in tests.py. The check it asks for, is_valid('/a~') is False, is already asserted in test_invalid, but the requested test name is absent. This is a blocker until added.
- Stub jsonpointer-stubs/__init__.pyi: only checked by ast.parse, no behavioral test. Not a behavior of the plan's tests.

No other blockers.
