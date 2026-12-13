# Summary: add `is_valid(pointer)` to jsonpointer.py

Branch: `sous/20261212-191529-f8a4`, three commits on top of master.

## What changed

- **`jsonpointer.py`**: new function `is_valid(pointer)`. It returns `True` when the input is the empty string, or a string that starts with `/` and has no `~` that is followed by anything other than `0` or `1`. It returns `False` for every other input. Non-string inputs (`None`, ints, bytes, lists, dicts) return `False` and do not raise. The check reuses the existing `JsonPointer._RE_INVALID_ESCAPE` pattern. The docstring has doctests for the empty string, a valid escape, a dangling `~`, and a missing leading slash.
- **`tests.py`**: new `IsValidTests` class with six tests:
  - empty string is valid
  - valid pointers (`/`, `/foo`, `/foo/0`, `/a~0b`, `/a~1b`, `/~01`)
  - missing leading slash is invalid (`foo`, `a/b`, `~0`)
  - bad tilde escape is invalid (`/a~`, `/a~2`, `/a~x`, `~`)
  - `test_decide_asked_for_this`, which checks `is_valid('/a~')` is `False`
  - non-string input is invalid and does not raise
- **`.sous/` files** (sous setup from init, not part of the feature): `scripts/tests.sh`, `workflows/quick.yaml`, `workflows/ticket.yaml`, `workflows/wrap-up.yaml`, and the agent definitions under `agents/`.

## How it was tested

- Ran the full suite with `python3 -m unittest` through `.sous/scripts/tests.sh`: **110 tests, all OK**. This includes the new `IsValidTests` and the existing doctests in `jsonpointer`.
- The `tests.sh` run printed a stale message saying the project has no npm test script and that the last line should be replaced. The script still runs `python3 -m unittest` after that message, so the tests did run. The message is misleading and should be removed.

## What the reviewer should look at first

1. **The regex reuse in `is_valid`.** It depends on `JsonPointer._RE_INVALID_ESCAPE` matching any `~` that is not followed by `0` or `1`. Check that the pattern also catches a trailing `~` at the end of the string. The `/a~` and `~` test cases cover this.
2. **Non-string handling.** The function returns `False` for `bytes` as well as for `None` and numbers. Confirm that is the intended behavior and not only a side effect.
3. **`test_decide_asked_for_this`.** It duplicates the `/a~` case already in `test_bad_tilde_escape_is_invalid`. It was added at the decide step's request. Keep it or fold it into the other test.
4. **The stale message in `.sous/scripts/tests.sh`.** Remove the `echo` line so the output matches what the script does.
