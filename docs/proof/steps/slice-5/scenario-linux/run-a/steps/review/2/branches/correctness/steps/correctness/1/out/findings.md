# Correctness review

No blockers.

Checked: is_valid in jsonpointer.py (6b55431) against plan step 1 (non-str returns False, '' True, fullmatch of /([^~]|~[01])*, no raise). Regex alternatives are disjoint by first char, so no catastrophic backtracking. Edge cases probed: '/a\n' True, '/a~/b' False, '/a/b~' False, '/a~10' True. Suite: 109 tests OK. Doctests in jsonpointer.py: 32 passed. IsValidTests exists in tests.py with test_decide_asked_for_this (f715879). No files changed.
