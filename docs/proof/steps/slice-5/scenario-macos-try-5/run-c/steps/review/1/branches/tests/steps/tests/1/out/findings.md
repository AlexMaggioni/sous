# Test review of 3dcc930 (is_valid)

Blockers in the tests, with file and line:

1. **tests.py:354-356, the skip decorator moved to the wrong class.** The `@unittest.skipUnless(hasattr(sys, 'get_int_max_str_digits'), ...)` decorator sits above the new `IsValidTests` class, not above `PairwiseTests` (line 385), which lost it. Why it matters: `IsValidTests` now skips on Python builds without `sys.get_int_max_str_digits`, which `is_valid` does not need, and `PairwiseTests` now runs where it used to be skipped. Fix: move the decorator back above `PairwiseTests`.

Missing tests, for behaviors of the plan that no test covers:

2. **Trailing `~` after a valid escape.** The plan says a trailing `~` is invalid. `IsValidTests` only checks `"/a~"`. Missing: `"/a~0~"` should be False.
3. **A `~` followed by a non-escape character other than the end.** Missing: `"/a~/b"` should be False (the `~` is followed by `/`).
4. **Only the character right after `~` is checked.** Missing: `"/a~01"` and `"/a~10"` should be True. This pins that the rule looks at one character after each `~`, not the whole token.
5. **The stub signature (plan step 2).** `jsonpointer-stubs/__init__.pyi:24` declares `is_valid(pointer: object) -> bool`. No test or type check covers it. The plan allowed either a mypy run or reading the file, and the implementer ran neither.
6. **"Never raises" for str subclasses and other objects with a `__str__`.** The non-str test covers `None`, `1`, `bytes`, `list`, `dict`, and `float`, which all return False. Missing: a `str` subclass that is valid should return True. This pins the `isinstance` path, not a raise.

Not blockers: the doctests (plan step 1) run through `load_tests`, and the four `IsValidTests` methods cover the rest of the plan's valid and invalid lists.
