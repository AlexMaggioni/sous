# Summary: add is_valid(pointer)

## What changed

- `jsonpointer.py`: new function `is_valid(pointer)` and a compiled regex `_VALID_POINTER_RE`.
  - The regex is `(?:/(?:[^~]|~[01])*)?`, matched with `fullmatch`. It accepts the empty string, or a string starting with `/` where every `~` is followed by `0` or `1`.
  - Non-`str` input returns `False`, so the function never raises for the types tested.
  - The docstring has two doctest examples.
- `tests.py`: imports `is_valid` and adds `IsValidTests` with four tests:
  - `test_valid_pointers`: `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~01"`, `"//"`, `"/a\n"`.
  - `test_invalid_pointers`: `"foo"`, `"/a~"`, `"/a~2"`, `"/~"`, `"/a~x"`, `"~0"`.
  - `test_decide_asked_for_this`: `is_valid('/a~')` is `False`. The decide step asked for this test on its first pass.
  - `test_non_str_returns_false_without_raising`: `None`, `0`, `b"/foo"`, `[]`, `{}`, `object()`.
- `.sous/` files from the sous init commit (agents, `scripts/tests.sh`, `workflows/quick.yaml`, `ticket.yaml`, `wrap-up.yaml`). These are workflow setup, not part of the ticket.

## How it was tested

- The full suite ran with `unittest`: 108 tests, all passing.
- `.sous/scripts/tests.sh` still runs only `git diff --check`, because the project has no npm test script. It does not run the Python tests. Its last line should be changed to the `unittest` command if the workflow is meant to gate on tests.

## Review history

- The first decide pass sent the work back to implement, as the run's check required, with the blocker to add `test_decide_asked_for_this`. Implement added it, and the suite stayed green.
- The second decide pass shipped with no blockers. Both reviews found none.
- The plan file says `'/a\n'` is invalid. The code and the tests treat it as valid, which follows the ticket's rule. The plan is out of date on this point, and the code is correct.

## What the reviewer should look at first

1. The regex in `jsonpointer.py`. Check that `fullmatch` with `[^~]` handles every case in the ticket, including newlines. `"/a\n"` is tested as valid.
2. Whether `is_valid` should accept non-string input as `False`, or whether the ticket meant only strings. The current choice follows "never raises".
3. The `.sous/scripts/tests.sh` gap noted above.
