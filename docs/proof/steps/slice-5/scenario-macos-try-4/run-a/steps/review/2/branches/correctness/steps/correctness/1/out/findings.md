# Correctness review: is_valid (commits 0e11415, 049f721)

No blockers.

Checked against the plan:
- Non-str input returns False through an isinstance guard, so it never raises.
- '' returns True. Strings without a leading "/" return False.
- Every "~" must be followed by "0" or "1". The existing `_RE_INVALID_ESCAPE` (`(~[^01]|~$)`) catches a trailing "~", a "~" followed by another character, and "~~0".
- Probed: '/a~' F, '/~' F, '/a~~' F, '/a~1~' F, '~0' F, '/a~é0' F, '\x00' F, '/a~0~1' T, '/a~0\n' T, '/a\n~0' T.
- The `$` in the regex only matters before a trailing newline, and `~\n` is already matched by `[^01]`, so it adds no bug.
- tests.py: `python3 -m unittest tests.IsValidTests` passes.
- test_decide_asked_for_this (049f721) checks is_valid('/a~') is False, as decide asked.
