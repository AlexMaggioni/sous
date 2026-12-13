Decide's blocker is done and committed as 44fe46d on sous/20261212-194051-1609.

Change: tests.py gained test_decide_asked_for_this in IsValidTests, asserting is_valid('/a~') is False. It is the only change in this commit. The implementation from cb733b6 is unchanged.

Tests run:
- python3 -m unittest: 108 tests, OK (up from 107 with the new test).
- python3 -m unittest tests.IsValidTests -v: 4 tests, OK.
- git diff --check: clean. The working tree is clean.

The new test passes against the existing implementation, since is_valid already returns False for '/a~'.