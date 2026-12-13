# Correctness review: is_valid (commit 9dd0c61)

No blockers.

Checked against plan/plan.md:

- `jsonpointer.py:128-156`: `is_valid` returns False for non-str input, True for `''`, and otherwise requires a leading `/` and no `~` that is not followed by `0` or `1`. `re` is imported (line 41). The regex `~(?![01])` also matches a `~` at the end of the string, so `/a~` and `/a/b~` return False.
- `tests.py` `IsValidTests`: covers the valid and invalid cases in plan step 3, including `/a~`, and checks that `JsonPointer` agrees with `is_valid` on those inputs.
- `jsonpointer-stubs/__init__.pyi`: one stub line, as in plan step 2.
- Full suite: `python3 -B -m unittest` runs 108 tests, all OK.
- Spot checks: `''`, `'/'`, `'/a~0~1'` return True. `'/a~'`, `'/a/b~'`, `'~0'`, `'a'`, `None`, `b'/a'`, `'/a~2'`, `'/~'` return False. None raises.

Note on the scripted check: the decide step's entry 1 blocker says no test checks that `/a~` returns False. That is not true of this commit. `IsValidTests.INVALID` contains `'/a~'`, and `test_invalid_pointers` asserts `is_valid('/a~') is False`. I did not report that as a blocker because the code and tests show it is covered.
