Added the extra is_valid test the decide step asked for, committed as bdb2fb6 on sous/20261213-025538-0993. This is entry 3 of 3, the last allowed.

Change: tests.py gets IsValidTests.test_tilde_before_slash_and_missing_leading_slash. It checks '/a~/b' (a tilde before a slash), '~0/a' (a valid escape with no leading slash) and 'a~1/b' all return False.

Tests run: sh .sous/scripts/tests.sh: 110 tests, OK. jsonpointer.py is unchanged from 041d5da.