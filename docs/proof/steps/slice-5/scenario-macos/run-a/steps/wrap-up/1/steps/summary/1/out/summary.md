# Summary: add `is_valid(pointer)` to jsonpointer.py

## What changed

- **`jsonpointer.py`**: new `is_valid(pointer)` function (commit 03b8811). It returns `True` when `pointer` is a string that is either empty or starts with `/` and has every `~` followed by `0` or `1`. It returns `False` otherwise. Non-string input (None, ints, bytes, lists, objects) returns `False`. The function never raises. It uses one regex, `re.fullmatch(r'|/(?:[^~]|~[01])*', pointer)`, after an `isinstance(pointer, str)` check. The docstring has doctests.
- **`jsonpointer-stubs/__init__.pyi`**: one line added so the type stubs expose `is_valid`.
- **`tests.py`**: import of `is_valid` plus a new `IsValidTests` class (commits 03b8811 and 23291c5). The class covers:
  - `test_valid` and `test_invalid`: lists of valid and invalid pointers, including `/a~` and `/~` (trailing tilde) and `/a~2`.
  - `test_decide_asked_for_this`: asserts `is_valid('/a~') is False`. The implement step added it because the decide step asked for it on entry 1.
  - `test_non_string_returns_false`: non-string inputs return `False`.
  - `test_agrees_with_jsonpointer`: every valid string builds a `JsonPointer` without error, and every invalid string raises `JsonPointerException`. This ties `is_valid` to the existing parser.
- **Run infrastructure (commit fda7048, not part of the ticket)**: `.sous/` files for the run. These are `agents/` (implementer, planner, reviewer), `workflows/` (quick, ticket, wrap-up), and `scripts/tests.sh`.

## How it was tested

- `last-tests` ran the suite: **109 tests, all OK** (1.375 s).
- `.sous/scripts/tests.sh` currently only runs `git diff --check` and prints a note that the project has no npm test script. Its last line should run the Python tests (`python3 -m unittest tests` or the equivalent). The run did not change that line.

## What the reviewer should look at first

1. **The regex in `is_valid`** (`jsonpointer.py`, the `re.fullmatch` line). Check that the alternation `|/...` correctly accepts only `""` and strings starting with `/`. Check that `[^~]` accepting newlines is intended.
2. **`test_agrees_with_jsonpointer`**. It is the strongest evidence that `is_valid` matches the existing parser's rules. Confirm that the VALID and INVALID lists in the test are the cases you want.
3. **`.sous/scripts/tests.sh`**. Its last line still needs to run the Python tests, as the script's own message says. Until then, the "tests" step does not run the suite on its own.
4. **The `test_decide_asked_for_this` test**. It duplicates `/a~` in `INVALID` and is there only because the decide step asked for it. It can stay or be folded into `test_invalid`.
