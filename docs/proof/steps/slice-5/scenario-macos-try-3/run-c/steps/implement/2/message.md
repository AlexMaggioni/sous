Added one more is_valid test, as the decide step asked, and committed it as 556d857.

Change: tests.py gets a new method test_valid_escape_before_trailing_tilde_is_invalid in IsValidTests. It asserts is_valid('/a~0~') and is_valid('/~1/~') are both False. No code changed.

Ran:
- python3 -m unittest tests.IsValidTests -v: 4 tests OK.
- sh .sous/scripts/tests.sh: 108 tests OK.

The implementation from f90e43e is unchanged.