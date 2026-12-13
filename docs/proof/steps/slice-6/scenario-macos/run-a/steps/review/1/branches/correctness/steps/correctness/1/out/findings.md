# Correctness review of 1d1bc6c (is_valid)

No blockers.

Checked against the ticket and plan:
- jsonpointer.py:449-465: the regex is fullmatch on str, so it never raises; the non-str check covers the input types the ticket names. '' is valid, a leading '/' is required, and each '~' must be followed by 0 or 1. The alternatives are disjoint, so matching is linear (a 100000-char input returns quickly).
- Deviation: the plan listed '/a\n' as invalid; the ticket makes a newline an ordinary character, so the code and test treat it as valid. This matches the ticket, so it is not a blocker.
- Tests: python3 -m unittest gives 107 tests, all OK. Spot checks: '/a~' False, '/a~1' True, '~1' False, '/~0/~1x' True.
