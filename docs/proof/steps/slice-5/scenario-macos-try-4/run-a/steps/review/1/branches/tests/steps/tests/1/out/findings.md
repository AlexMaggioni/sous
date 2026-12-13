# Test review: is_valid (commit 0e11415)

No blockers.

Every behavior in plan/plan.md step 1 has a test in tests.py (IsValidTests):
- Empty string returns True: test_empty_string_is_valid.
- Valid pointers ('/', '/foo', '/foo/0', '/a~0b', '/a~1b', '/~01'): test_valid_pointers.
- Missing leading slash returns False ('foo', 'a/b', '~0'): test_missing_leading_slash_is_invalid.
- Bad or trailing "~" returns False ('/a~', '/a~2', '/a~x', '~'): test_bad_tilde_escape_is_invalid.
- Non-str input returns False without raising (None, 1, b'/a'): test_non_string_is_invalid_and_does_not_raise.

Not a blocker: the plan says to add test_decide_asked_for_this only when decide asks for it. It names no behavior that is otherwise untested, since '/a~' is already covered by test_bad_tilde_escape_is_invalid. The decide step's check on that name is decide's call, not this review's.
