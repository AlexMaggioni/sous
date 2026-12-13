Added test_decide_asked_for_this to IsValidTests in tests.py, as decide asked. It checks is_valid('/a~') is False. Committed as 049f721 on this branch.

Ran: python3 -m unittest tests.IsValidTests (OK), python3 -m unittest (OK), sh .sous/scripts/tests.sh (exit 0).

Note: this test passes on the current code, as decide expected. No jsonpointer.py changes in this entry.