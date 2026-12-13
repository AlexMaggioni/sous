Added the one more is_valid test that decide asked for, and committed it as bd704b5 on this branch.

Change: tests.py gets test_escape_followed_by_digits in IsValidTests. It checks that the digits after a valid ~0 or ~1 are ordinary characters, with '/a~01', '/a~10', '/a~010', '/a~001', and '/a~012' all True.

Ran:
- python3 -m unittest tests.IsValidTests -v: 4 tests, OK
- sh .sous/scripts/tests.sh: 108 tests, OK

The function in jsonpointer.py is unchanged from dcd9e02.