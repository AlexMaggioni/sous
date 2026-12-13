Added the test the decide step asked for and committed it as 7e8bbd8.

Change: tests.py gets a new method test_invalid_tilde_before_valid_escape_is_invalid in IsValidTests. It asserts is_valid('/~~0') is False. No implementation code changed.

Ran:
- python3 -m unittest tests.IsValidTests -v: 5 tests OK.
- sh .sous/scripts/tests.sh: 109 tests OK.

is_valid('/~~0') already returns False, because the lookahead ~(?![01]) matches the first "~", which is followed by "~".