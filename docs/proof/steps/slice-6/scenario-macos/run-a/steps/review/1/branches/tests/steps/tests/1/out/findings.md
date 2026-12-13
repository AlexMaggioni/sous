# Test review: is_valid (commit 1d1bc6c)

Blockers: two behaviors of the plan's rule ("every ~ is followed by 0 or 1") have no test. The code handles both correctly; the tests just do not pin them.

1. tests.py:707-711 (`test_invalid_pointers`): no case where a valid escape comes first and a bad "~" follows it, e.g. "/a~0~". The code returns False for it. Without a test, a regression that only checks the first "~" would pass the suite.
2. tests.py:707-711 (`test_invalid_pointers`): no case with two "~" in a row, e.g. "/a~~0". The code returns False for it. This is the other form of "a ~ not followed by 0 or 1" and is untested.

Not blockers, for the record:
- "/a\n" is listed as valid in tests.py:702-705. The plan said invalid. The ticket rule makes a newline an ordinary character, so valid is correct. The deviation is noted by implement and matches the ticket.
- test_decide_asked_for_this is not present. It is not a behavior of the plan. Its check, is_valid('/a~') is False, is already covered by "/a~" in tests.py:707-711.
- Every other plan behavior is covered: "" valid, leading "/" required (e.g. "foo"), "~" at end, "~2", "~x", "~" alone, "~0" without leading slash, and non-str input returning False without raising (tests.py:712-715).
