# Summary: add `is_valid(pointer)`

## What changed

- `jsonpointer.py`: new function `is_valid(pointer)`. It returns `True` when `pointer` is a valid JSON pointer: the empty string, or a string that starts with `/` in which every `~` is followed by `0` or `1`. It returns `False` otherwise. It also returns `False` for any non-string input, so it never raises. The check is one compiled regex, `(/(?:[^~]|~[01])*)?`, used with `fullmatch`. The alternatives cannot overlap on their first character, so matching takes linear time. The docstring includes doctests.
- `tests.py`: imports `is_valid` and adds `IsValidTests` with four tests:
  - valid pointers (`''`, `/`, `//`, `/foo/0`, `/a~0b`, `/a~1b`, `/~01`, names with spaces or a newline, non-ASCII);
  - invalid pointers (`foo`, `a/b`, `~0`, `/~`, `/a~`, `/~2`, `/a~x`, `/~a/b`);
  - non-string inputs (`None`, bytes, int, list, dict) return `False`;
  - odd long strings return a `bool` without raising.
- `.sous/` (commit `686f4eb`, from sous init): workflow files `ticket.yaml`, `quick.yaml`, `wrap-up.yaml`, agent definitions, and `scripts/tests.sh`. These are scaffolding for the sous runs, not part of the ticket's feature.

Commits on this branch (`master..HEAD`):

- `686f4eb` Add sous: init's files, tests.sh running the tests, and quick.yaml
- `0b2e69d` Add is_valid(pointer) to check JSON pointer syntax

## How it was tested

- `python3 -m unittest` ran 108 tests, all passing, both in the wrap-up's `last-tests` step (through `.sous/scripts/tests.sh`) and again in this step.
- The `last-tests` output says `tests.sh` only runs `git diff --check`. That message is stale. The script's last line is already `exec python3 -m unittest`, so the tests did run.
- The doctests in the new docstring run as part of the suite through `load_tests`.

## What the reviewer should look at first

1. The regex in `jsonpointer.py`. Check that it accepts exactly the grammar in the ticket: `~` must be followed by `0` or `1`, and a pointer that is not empty must start with `/`. Test strings to try: `/~`, `/~2`, `~0`, `a/b`.
2. The non-string branch. It returns `False` for every non-`str` input, including `bytes`. Confirm that is the intended behavior and not an error.
3. The `.sous/` files come in the same branch as the feature. Decide whether they belong in this ship or in a separate change.
