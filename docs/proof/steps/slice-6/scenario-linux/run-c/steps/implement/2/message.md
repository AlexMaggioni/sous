Added the one test the decide step asked for and committed it as f869af3 on sous/20261213-025538-0993.

Change: tests.py gets a new IsValidTests.test_invalid_escape_in_later_token. It checks that a trailing '~' in a later token is rejected ('/a~0/b~' and '/a~0/b/c~1d~' give False), and that a valid escape in a later token is accepted ('/a~0/b~1c' gives True).

Tests run:
- python3 -munittest tests.IsValidTests: OK.
- sh .sous/scripts/tests.sh: 109 tests, OK.

The implementation in jsonpointer.py is unchanged from 041d5da.