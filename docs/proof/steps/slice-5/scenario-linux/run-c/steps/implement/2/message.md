Addressed the decide blocker "Add one more test of is_valid." by adding test_tilde_only_followed_by_0_or_1 to IsValidTests in tests.py. It checks '/a~00' and '/a~10/b' are valid, and '/~' and '/a~/b~0' are invalid. Committed as 84973ac on sous/20261213-013248-282d.

Ran: python3 -m unittest tests.IsValidTests (6 tests OK), python3 -m unittest (110 tests OK), sh .sous/scripts/tests.sh (exit 0).