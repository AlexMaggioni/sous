Added the requested test case, committed as d071269 on sous/20261212-215048-c357.

Change: tests.py, IsValidTests.test_invalid_pointers now also checks '/~0~2', which must be False because the second "~" is followed by "2". I also checked directly that is_valid('/~0~2') is False and is_valid('/~0~1') is True.

Ran: sh .sous/scripts/tests.sh (python3 -m unittest): Ran 107 tests, OK. git diff --check: clean.

Only tests.py changed in this entry. No implementation change.