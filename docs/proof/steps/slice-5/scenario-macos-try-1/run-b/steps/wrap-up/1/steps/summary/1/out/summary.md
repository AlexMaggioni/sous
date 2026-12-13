# Summary: add `is_valid(pointer)` to jsonpointer

## What changed

Ticket: add a function `is_valid(pointer)` to `jsonpointer.py`. It returns `True` when the string is a valid JSON pointer and `False` otherwise. It never raises.

- **`jsonpointer.py`**: new `is_valid(pointer)` and a module-level compiled regex `_RE_VALID_POINTER`.
  - A non-`str` argument returns `False`.
  - Otherwise the function calls `fullmatch` on `(/([^~]|~[01])*)?`. The empty string matches. Any other match starts with `/`, and every `~` is followed by `0` or `1`.
  - The docstring has doctests for `''`, `'/a~1b'`, and `'/a~2'`.
- **`tests.py`**: new `IsValidTests` class, and `is_valid` added to the import from `jsonpointer`.
  - `test_valid`: `''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~0~1'`, `'//'`, `'/a b'`, `'/c%d'`.
  - `test_invalid`: `'foo'`, `'~0'`, `'/a~'`, `'/a~2'`, `'/a~x'`, `'/a~/b'`.
  - `test_non_strings_return_false`: `None`, `1`, `b'/a'`, `['/a']`.
  - `test_agrees_with_constructor`: for every case above, `is_valid` gives the same answer as `JsonPointer(...)` construction, which is the existing behavior.
- **`.sous/`**: the branch also holds the sous setup from the init commit (`ae9f417`): agent definitions, `ticket.yaml`, `quick.yaml`, `wrap-up.yaml`, and `scripts/tests.sh`. These are not part of the ticket.

Commits on this branch (from `master`):
- `ae9f417` Add sous: init's files, tests.sh running the tests, and quick.yaml
- `94a1087` Add is_valid() to check JSON pointer strings

## How it was tested

- The `last-tests` step ran `.sous/scripts/tests.sh`, which exited with code 0. The script ran `python3 -m unittest` and reported `Ran 108 tests in 1.606s`, `OK`.
- The script also printed a notice that the project has no npm test script. That notice is stale: the last line of `tests.sh` already runs the unit tests. It is harmless but misleading.
- I did not run the doctests in `jsonpointer.py` separately. The unittest run does not collect them.

## What the reviewer should look at first

1. **The regex.** `[^~]` matches every character except `~`, including `/`, so `//` is valid and `/a b` is valid. Check that this matches the ticket's rule, which only constrains `~`. The regex is written as a fullmatch of the whole string, so a trailing `~` or a stray `~2` fails as intended.
2. **Non-string input.** The ticket says the function never raises. The `isinstance(pointer, str)` guard covers `None`, numbers, bytes, and lists. Check that a `str` subclass is acceptable.
3. **`tests.sh` notice.** The stale message in `.sous/scripts/tests.sh` (the "no npm test script" line) is written to stderr on every run. Consider removing it once the project's test command is confirmed.
