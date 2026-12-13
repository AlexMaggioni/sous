Not shipping (ship: false). Verdict saved at .sous/out/20261212-193622-ee3f/decide.1/verdict.json.

Blocker, as the run requires: Add one more test of is_valid.

Also fix these from the test review (review/tests/findings.md):
- tests.py:354-356: the skipUnless(hasattr(sys, 'get_int_max_str_digits')) decorator sits on IsValidTests, not PairwiseTests (line 385). Move it back above PairwiseTests. IsValidTests must not skip.
- Missing tests to consider: "/a~0~" is False (trailing ~ after a valid escape); "/a~/b" is False; "/a~01" is True (only the character after ~ is checked); a str subclass that is valid returns True.
- The stub signature in jsonpointer-stubs/__init__.pyi:24 (is_valid(pointer: object) -> bool) has no test or mypy check.

Correctness review: no blockers.