# Summary: add `is_valid(pointer)` to jsonpointer

## What changed

- `jsonpointer.py`: new `is_valid(pointer)`. It returns True when `pointer` is a string that is either empty or starts with "/" and has every "~" followed by "0" or "1". It returns False otherwise, including for non-string input. It never raises. It is implemented as a `fullmatch` against the precompiled regex `_RE_VALID_POINTER`. The docstring has three doctest examples.
- `jsonpointer-stubs/__init__.pyi`: adds the type stub `def is_valid(pointer: object) -> bool`.
- `tests.py`: imports `is_valid` and adds `IsValidTests` with four tests:
  - `test_valid_pointers` and `test_invalid_pointers` cover the spec cases.
  - `test_non_string_input_returns_false` covers None, int, bytes, list, and dict.
  - `test_agrees_with_jsonpointer` checks that `is_valid` agrees with `JsonPointer()`, which raises on the invalid cases.
  - `test_decide_asked_for_this` checks `is_valid('/a~') is False`. The decide step requested it, and the implement step added it.
- The `.sous/` workflow files, agents, and `tests.sh` were committed earlier on this branch (commit 96cc806). They are not part of this change.

## How it was tested

- `python3 tests.py` (run through `.sous/scripts/tests.sh`): 109 tests, all OK. This includes the new `IsValidTests` and the doctests in `jsonpointer`.
- The `tests.sh` script still ends with `git diff --check`. The step output noted that the project has no npm test script. The script's last line should be replaced with the Python test command so the wrap-up gate runs the real tests. I did not change it in this step.

## What the reviewer should look at first

1. The regex `(?:/(?:[^/~]|~[01])*)*` in `jsonpointer.py`. Check that it accepts exactly the RFC 6901 grammar. The `*` on the outer group allows an empty match, so `fullmatch` accepts "" and any run of "/"-prefixed segments. Confirm that no input can match the regex and still fail the spec.
2. `test_agrees_with_jsonpointer`. It is the only test that ties the new function to the existing `JsonPointer` parser. Confirm that its valid and invalid lists match the real behavior.
3. The decide-requested test `test_decide_asked_for_this`. It duplicates a case already in `test_invalid_pointers`. It is there because the workflow asked for it, not for coverage.
