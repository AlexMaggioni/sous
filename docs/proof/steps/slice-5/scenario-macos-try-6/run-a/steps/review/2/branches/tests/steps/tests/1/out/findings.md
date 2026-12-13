# Missing tests for is_valid

Suite run: `python3 -m unittest` gives 108 tests, OK. The doctests in `jsonpointer.py` (`load_tests`) also run.

Covered: the empty string, a leading `/`, valid `~0`/`~1`, invalid lone `~`, `~2`, `~x`, a `~` at the start, non-string input (`None`, `1`, bytes, list), and the dangling tilde added for decide.

Missing:

1. **Trailing newline.** `jsonpointer.py` line 448 (`is_valid`) uses `re.fullmatch` instead of `$` on purpose, so `"/a\n"` is valid and `"/a~\n"` is invalid. Plan step 1 names this quirk, but `tests.py` `IsValidTests` (lines 367-384) has no case for it. A regression to `re.match` with `$` would pass the current tests.
2. **Newline inside the pointer.** `"/a\n/b"` is valid per the rule, and no test pins it. Same reason as item 1.
3. **Tilde followed by a digit that is not 0 or 1 but is part of a longer run.** `"/a~10"` (valid: `~1` then `0`) and `"/a~01"` (valid: `~0` then `1`) are not tested. The valid list at lines 369-372 covers only `~0b`, `~1b`, `~0~1`.
4. **Non-ASCII characters.** `"/é"` and `"/ "` are valid, and no test covers non-ASCII input.

No blockers for the ticket's stated behavior. Items 1 and 3 are the ones most likely to hide a regression.
