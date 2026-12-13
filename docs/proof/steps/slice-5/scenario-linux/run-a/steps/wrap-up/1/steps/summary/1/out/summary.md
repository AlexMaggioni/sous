# Summary: add is_valid(pointer) to jsonpointer.py

## What changed

- `jsonpointer.py`: new `is_valid(pointer)`, placed after `resolve_pointer`. It returns True for the empty string, or for a string starting with "/" in which every "~" is followed by "0" or "1". Anything else returns False. Non-string input returns False, so the function never raises. The regex `/([^~]|~[01])*` is matched with `fullmatch`.
- `tests.py`: new `IsValidTests` class, with `is_valid` added to the existing import. It covers:
  - valid and invalid pointer strings;
  - a regression test, `test_decide_asked_for_this`, for `is_valid('/a~') is False`, added at the request of the decide step;
  - non-string inputs (None, int, bytes, list, dict, object) returning False;
  - agreement with `JsonPointer`: valid strings construct without error, invalid ones raise `JsonPointerException`.
- Doctests in the `is_valid` docstring.
- The branch also carries the sous workflow setup from the init commit (`.sous/` agents, scripts, and workflows). That is not part of the ticket.

Commits on `sous/20261213-013247-a3b2`:
1. `bf4533f` Add sous: init's files, tests.sh running the tests, and quick.yaml
2. `6b55431` Add is_valid() to check JSON pointer syntax
3. `f715879` test: add test_decide_asked_for_this for is_valid('/a~')

## How it was tested

- Full suite: the test run reported 109 tests, all OK (0.73s). The count went from 108 before `test_decide_asked_for_this` was added to 109.
- The reviews found no blockers, and decide approved shipping on entry 2.
- `.sous/scripts/tests.sh` runs `python3 -m unittest` as its last line. The "no npm test script" message printed to stderr is left over from the init template and is harmless.

## What the reviewer should look at first

1. The regex in `jsonpointer.py` (`_RE_VALID_POINTER`). Check that `[^~]` accepting any character, including newlines and non-ASCII, matches the spec.
2. Whether `is_valid` agrees with how `JsonPointer` parses pointers. `test_agrees_with_jsonpointer` covers only a short list of cases.
3. `tests.sh` and the `.sous/` files, which are unrelated to the ticket but are in the same branch.
