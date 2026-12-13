# Summary: add `is_valid(pointer)` to jsonpointer.py

## What changed

Branch `sous/20261212-194459-6980` has two commits on top of `master`.

- `0475879 Add is_valid() to check JSON pointer syntax` holds the ticket's change.
  - `jsonpointer.py`: new `is_valid(pointer)`, placed after `resolve_pointer`. It returns `True` for the empty string and for strings that start with `/` where every `~` is followed by `0` or `1`. It returns `False` for everything else, including non-string input. It never raises.
  - Implementation: a `isinstance(pointer, str)` check, an empty-string check, then `re.fullmatch(r'/(?:[^~]|~[01])*', pointer)`.
  - `tests.py`: `is_valid` is imported. A new `IsValidTests` class has four tests:
    - valid pointers, including `''`, `/`, `//`, `/~01`, `/~10`, and `/ `
    - invalid pointers, including `a`, `foo/bar`, `~0`, `/~`, `/a~`, `/~2`, `/~a`, `/a~/b`, and `/a~~b`
    - non-string input (`None`, `0`, `1.5`, bytes, list, dict) returns `False`
    - agreement with the `JsonPointer` constructor: valid strings construct, invalid strings raise `JsonPointerException`
  - The docstring carries doctests for the main cases.
- `fda7048 Add sous: init's files, tests.sh running the tests, and quick.yaml` is sous setup, not part of the ticket. It adds `.sous/agents/*`, `.sous/scripts/tests.sh`, and `.sous/workflows/{quick,ticket,wrap-up}.yaml`.

Diff size against `master`: 9 files, 203 insertions, 1 deletion. The deletion is the `from jsonpointer import` line in `tests.py`, which now also imports `is_valid`.

## How it was tested

- `python3 -m unittest` runs 108 tests, all passing. I ran it again during wrap-up and got the same result.
- The `last-tests` step exited 0 with the same 108-test result.
- `.sous/scripts/tests.sh` prints a notice that says it only runs `git diff --check`, and asks for its last line to be replaced. That notice is stale. The last line already runs `python3 -m unittest`, so the tests do run. The notice text should be fixed or removed.

## What the reviewer should look at first

1. The regex in `is_valid`: `/(?:[^~]|~[01])*`. Check that `[^~]` accepts every character other than `~`, including `/` and newlines, which is what the ticket's rule needs. Check that a trailing lone `~` fails, since the `fullmatch` needs every `~` to be followed by `0` or `1`.
2. The "never raises" claim. The only operations are an `isinstance` check and a regex match on a string, so no exception is expected. Confirm no path accepts a non-string and reaches `re`.
3. The agreement test with `JsonPointer`. It assumes `JsonPointer` rejects exactly the strings that `is_valid` rejects. If the constructor has other checks, this test would fail, and that would be a real finding.
4. The sous files in `fda7048`. They are outside the ticket. Decide whether they belong in this branch or in a separate one.

## Open points

- None blocking. The decide step reported ship true with no blockers.
