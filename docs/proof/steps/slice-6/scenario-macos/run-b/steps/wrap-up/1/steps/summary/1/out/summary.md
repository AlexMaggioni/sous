# Summary: add `is_valid(pointer)` to jsonpointer.py

Branch: `sous/20261212-215048-e41f`, two commits on top of `master`.

## What changed

- `f0f1116 Add is_valid() to check JSON pointer strings` adds `is_valid(pointer)` to `jsonpointer.py`. It returns `True` for the empty string, and for any string that starts with `/` where every `~` is followed by `0` or `1`. It returns `False` otherwise.
- The function never raises. A non-string argument returns `False`. The check is one precompiled regular expression, `(?:/(?:[^~]|~[01])*)?`, applied with `fullmatch`. Every alternative starts with a different character, so the match cannot backtrack badly on long input.
- The same commit adds a `IsValidTests` class to `tests.py` and imports `is_valid` there. The tests cover:
  - valid pointers, such as `''`, `/`, `//`, `/a~0b`, `/~0~1`, and `/~01`;
  - invalid pointers, such as `foo`, `' /a'`, `/a~`, `/a~2`, `/a~x`, `~0`, `/~`, and `/a/b~`;
  - non-string inputs (`None`, `0`, `b'/a'`, a list, and `object()`), which must return `False`;
  - agreement with `JsonPointer(p)`. The function must return `True` exactly when the constructor accepts the string.
- The function's docstring has doctests, and the existing `load_tests` hook runs them.
- `1a37e72 Add sous: init's files, tests.sh running the tests, and quick.yaml` adds the sous workflow files, agent prompts, and `.sous/scripts/tests.sh`. These are run-infrastructure files, not part of the feature.

## How it was tested

- The last `last-tests` step ran `python3 -m unittest` through `.sous/scripts/tests.sh`. It ran 108 tests and all passed.
- `tests.sh` still prints a notice that the project has no npm test script and only runs `git diff --check`. That notice is out of date. The script's last line already runs `python3 -m unittest`, so the notice is misleading. It is worth cleaning up in a follow-up.
- This wrap-up step did not run the implement-step timing check (`sleep 60`, then the tests). I can't confirm from the branch history whether it ran in the implement step.

## What the reviewer should look at first

1. The regex in `jsonpointer.py` (`_VALID_POINTER_RE`). Confirm that it matches the ticket's rule exactly. `[^~]` also matches `/` and newlines, which is intended.
2. The `IsValidTests.INVALID` list in `tests.py`. Check that each entry is invalid under the ticket's rule and that none is only invalid by accident.
3. The `test_agrees_with_jsonpointer` test. It ties `is_valid` to the library's own parser. If the library's rules are looser or stricter than the ticket, this test fails, and that is the first thing to check.
