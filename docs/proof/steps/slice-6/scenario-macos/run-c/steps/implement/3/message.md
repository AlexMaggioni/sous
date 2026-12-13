Added one more is_valid test, committed as e9f9b8e on sous/20261212-215048-c357.

Change: tests.py, IsValidTests.test_valid_pointers now includes '/a/b/~1/~0/~1~0', a longer pointer with several valid escapes. I confirmed directly that is_valid returns True for it.

Ran: sh .sous/scripts/tests.sh (python3 -m unittest): Ran 107 tests, OK. git diff --check: clean.

Only tests.py changed in this entry. No implementation change. This is the last entry, so I have not changed the decision to send it back again.