# Summary: add `is_valid(pointer)`

## What changed

- `jsonpointer.py`: new function `is_valid(pointer)`. It returns `True` for the empty string and for strings that start with `/` and have no `~` followed by anything other than `0` or `1`. It returns `False` for everything else, including non-string input. It reuses the existing `JsonPointer._RE_INVALID_ESCAPE` pattern and does not raise. It has a docstring with doctest examples.
- `jsonpointer-stubs/__init__.pyi`: one-line stub for `is_valid`.
- `tests.py`: imports `is_valid` and adds `ValidityTests`. The tests cover the empty string, valid pointers, a missing leading slash, bad escapes, a lone `~` at the end (`/a~`, `/a~/`), agreement with `JsonPointer` on a mixed list, and non-string inputs (`None`, `1`, bytes, list), which must return `False` without raising.
- `.sous/` files (agents, workflows, `scripts/tests.sh`) came in with the earlier `sous: init` commit. They are not part of the ticket.

Commits on this branch: `ae9f417` (sous init files) and `f380f29` (`is_valid`).

## How it was tested

- `python3 -m unittest` runs 111 tests, all passing. This includes the 7 new `ValidityTests`.
- The `test_agrees_with_JsonPointer` case checks that `is_valid` matches whether `JsonPointer(...)` raises, over both valid and invalid inputs.

## For the reviewer

- The decide step asked for a test that `is_valid` returns `False` for a pointer ending in a lone `~`, such as `/a~`. That test already exists: `test_lone_tilde_at_end_is_invalid` covers `/a~` and `/a~/`. No change was needed.
- `.sous/scripts/tests.sh` still has the placeholder last line that only runs `git diff --check` in the echo branch. It falls through to `python3 -m unittest`, which is the correct command for this project. The script's comment still says to replace the last line. That is left as is.
- Start the review with `jsonpointer.py` (`is_valid`, around line 128) and the `ValidityTests` class in `tests.py`.
