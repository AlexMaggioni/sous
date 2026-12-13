Added the blocker test as decide asked, and committed it as 23291c5 on sous/20261212-194459-23a5.

Change: tests.py, IsValidTests.test_decide_asked_for_this, which asserts is_valid('/a~') is False. The commit touches only tests.py. No other code changed.

Ran: python3 -munittest (109 tests, OK). python3 -munittest tests.IsValidTests.test_decide_asked_for_this -v (1 test, OK). git diff --check (clean).