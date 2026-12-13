# Correctness review of f15affa (is_valid)

No blockers.

Checked against plan.md: empty string, leading-slash rule, every ~ followed by 0 or 1, non-strings return False without raising. The regex |/(?:[^~]|~[01])* matches the plan's language; its alternatives are disjoint on the first character, so matching is linear. Probed edge cases (empty, '/a~', '~0', '/a~~0', '/a\n', '/~01', non-strings) and the full suite (108 tests) passes. No files changed.
