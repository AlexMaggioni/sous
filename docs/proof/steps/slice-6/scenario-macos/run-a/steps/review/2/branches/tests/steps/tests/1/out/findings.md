# Test review: is_valid (commits 1d1bc6c, 2380f3e)

No blockers.

Coverage against plan/plan.md:
- Valid list: "", "/", "/foo", "/foo/0", "/a~0b", "/a~1b", "/~01", "//" are covered by test_valid_pointers.
- Invalid list: "foo", "/a~", "/a~2", "/~", "/a~x", "~0" are covered by test_invalid_pointers. "/a~" is also covered by test_decide_asked_for_this.
- Non-str input (None, 0, b"/foo", [], {}, object()) returns False without raising, covered by test_non_str_returns_false_without_raising.

Discrepancy (not a missing test, but it needs a decision):
- tests.py lists "/a\n" under valid pointers (test_valid_pointers, tests.py:~704). The plan lists "/a\n" (trailing newline) under invalid pointers, and the code comment at jsonpointer.py (is_valid, _VALID_POINTER_RE) says a trailing newline does not pass. The code does pass it: `[^~]` matches "\n", so fullmatch returns True.
- The ticket's wording ("starts with "/" in which every "~" is followed by "0" or "1") accepts "/a\n", so the test and code match the ticket. The plan and the code comment are the outdated parts. Either update the plan and comment, or change the regex and the test if rejecting newlines is wanted.
