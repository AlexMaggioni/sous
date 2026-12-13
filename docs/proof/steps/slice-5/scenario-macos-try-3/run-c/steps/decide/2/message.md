Ship is false. Blocker: Add one more test of is_valid.

Detail from the tests review (tests.py:1071-1090): no test covers an invalid "~" directly before a valid escape. is_valid('/~~0') must return False. A check that only looks for some "~0" or "~1" in the string would accept it. Suggested test: self.assertIs(is_valid('/~~0'), False), in test_invalid_pointers or next to the trailing-tilde test.

The correctness review found no blockers. Everything else in the plan has a test.

Verdict written to .sous/out/20261212-191119-76d5/decide.2/verdict.json.