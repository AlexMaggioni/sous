# Summary: add `is_valid(pointer)` to jsonpointer

## What changed

The ticket asked for a function that returns True when a string is a valid JSON pointer and False otherwise, and never raises. The branch `sous/20261212-194051-3457` has two commits on top of master.

### Feature code

- `jsonpointer.py`: new module-level function `is_valid(pointer)`, placed after `resolve_pointer` and before `pairwise`.
  - It returns False for any non-`str` input.
  - For strings, it runs `re.fullmatch` against `_RE_VALID_POINTER = (/([^~]|~[01])*)?`. The pattern accepts the empty string, or a string that starts with `/` where each `~` is followed by `0` or `1`.
  - It does not call `JsonPointer(...)`, because the constructor raises on bad input.
  - The docstring has doctests for the main cases. The module's doctest suite runs them through `load_tests`.
- `jsonpointer-stubs/__init__.pyi`: one stub line, `def is_valid(pointer: Any) -> bool: ...`, next to `resolve_pointer`.

### Tests

- `tests.py`: `is_valid` is added to the existing `from jsonpointer import ...` line. A new class `IsValidTests` sits before `VerboseExceptionsTests`. It has four tests:
  - `test_valid_pointers`: includes `''`, `'/'`, `'//'`, `'/foo/'`, `'/a~0b'`, `'/~01'`, `'/ '`, and non-ASCII text.
  - `test_invalid_pointers`: includes `'foo'`, `'/foo~'`, `'/a~2'`, `'/~'`, `'~0'`, and `'//~'`.
  - `test_non_string_inputs_return_false`: `None`, `1`, `bytes`, `list`, `dict`, and a `JsonPointer` object.
  - `test_agrees_with_json_pointer_parser`: each valid string builds a `JsonPointer` without error, and each invalid string makes `JsonPointer` raise `JsonPointerException`. This ties the new check to the existing parser.

### Other files on the branch

Commit `33f2727` adds sous setup files: `.sous/agents/*`, `.sous/scripts/tests.sh`, `.sous/workflows/{quick,ticket,wrap-up}.yaml`. These are not part of the ticket. They should be reviewed separately or left out of the merge.

## How it was tested

- The last test step ran `tests.sh`, which runs `python3 -m unittest`. The result was 108 tests, all OK, with no failures or errors. That count includes the doctests and the new `IsValidTests` class.
- `tests.sh` still prints a notice that the project has no npm test script. That notice is only text from the script's fallback branch. The unittest run itself passed.
- I did not re-run the tests in this step. The result above comes from the last-tests step output.
- I did not see the implement step's required `sleep 60 && python3 -m unittest` run in this step's context, so I cannot confirm from here that it ran.

## What the reviewer should look at first

1. The regex `(/([^~]|~[01])*)?` in `jsonpointer.py`. `[^~]` matches `/` and newlines, which RFC 6901 allows. Confirm that matches the spec.
2. The non-`str` branch. The function returns False for `bytes` and for `JsonPointer` objects, rather than raising a `TypeError`. This meets "never raises", but it also means a `JsonPointer` object is reported as invalid even though it holds a valid pointer. Confirm that is the intended behavior.
3. The stub line in `jsonpointer-stubs/__init__.pyi`. It was added because the stubs mirror the public API. Drop it if the stubs are not meant to track new functions.
4. The sous setup files in commit `33f2727`, which are outside the ticket's scope.
