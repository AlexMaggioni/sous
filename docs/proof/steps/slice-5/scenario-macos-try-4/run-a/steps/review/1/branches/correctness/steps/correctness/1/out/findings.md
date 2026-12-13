# Correctness review: commit 0e11415 (is_valid)

No blockers.

Checked against plan/plan.md:
- Non-str input returns False via isinstance, before any regex call, so it cannot raise.
- "" returns True; strings without a leading "/" return False.
- Escape check reuses JsonPointer._RE_INVALID_ESCAPE "(~[^01]|~$)", which rejects a bare "~", "~" followed by other characters, and a trailing "~".
- Probes: "/a~" False, "/a~0" True, "/a~1" True, "~1" False, "/~" False, "//" True, "/a~\n" False.
- python3 -m unittest tests: 109 OK. python3 -m doctest jsonpointer.py: OK.
