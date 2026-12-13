Added test_decide_asked_for_this to IsValidTests in tests.py, as decide's blocker asked. It asserts is_valid('/a~') is False. Committed as 7946505 on sous/20261213-025538-65c6; the tree is clean.

Tests run:
- `python3 -munittest tests.IsValidTests -v`: 5 passed.
- `python3 -munittest`: 109 passed.
- `sh .sous/scripts/tests.sh`: passed.

No other changes in this entry.