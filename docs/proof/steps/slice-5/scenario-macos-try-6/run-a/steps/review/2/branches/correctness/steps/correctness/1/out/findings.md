# Correctness review

No blockers.

Checked: commits cb733b6 (is_valid) and 44fe46d (decide test) against plan/plan.md. Full suite: 108 tests OK. Edge cases (trailing newline, lone "~", "/~\n", surrogate string, "/a~1") return the expected values. Non-str input returns False without raising.
