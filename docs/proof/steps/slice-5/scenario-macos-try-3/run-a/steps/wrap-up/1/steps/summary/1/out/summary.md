# Summary: add `is_valid(pointer)`

## What changed

- `jsonpointer.py`: new function `is_valid(pointer)`, placed after `resolve_pointer`.
  - Returns `True` for the empty string, and for strings that start with `/` where every `~` is followed by `0` or `1`.
  - Returns `False` for everything else, including non-string inputs (`None`, `1`, `b'/a'`, lists). It never raises.
  - It checks syntax only. It does not check whether the pointer resolves in a document.
  - Docstring includes doctests for `/a/b`, `/a~1b`, `/a~`, `a`, and `None`.
- `jsonpointer-stubs/__init__.pyi`: one line added so the type stub exports `is_valid`.
- `tests.py`: `is_valid` added to the import list. New class `IsValidTests` with four tests:
  - `test_valid_pointers`: valid cases, including `''`, `/`, `//`, `/~0`, `/~1`, `/a b`.
  - `test_invalid_pointers`: invalid cases, including `foo`, `~0`, `/a~`, `/a~2`, `/a~x`, `/~`, `/a/b~`.
  - `test_non_string_inputs_return_false`.
  - `test_agrees_with_constructor`: checks that `is_valid` agrees with `JsonPointer(...)`, which raises `JsonPointerException` on the invalid cases.
- Scaffolding from earlier commits on this branch (`686f4eb`): `.sous/` agent, script, and workflow files. `.sous/scripts/tests.sh` still runs only `git diff --check` and prints a note asking for the real test command. It has not been changed to run `python3 -m unittest`, so this run's test pass came from the workflow's own test step, not from that script.

## How it was tested

- The workflow test step ran `tests.py`: 108 tests, all OK.
- The `/a~` case is covered. `IsValidTests.INVALID` contains `'/a~'`, which `test_invalid_pointers` asserts returns `False`. This is at `tests.py` around line 1168.

## What to look at first

1. `jsonpointer.py`, the `is_valid` body. The check is `pointer.startswith('/') and re.search(r'~(?![01])', pointer) is None`. A trailing `~` matches the negative lookahead because there is no following character, so it is rejected. Confirm `re` is imported in `jsonpointer.py`; the tests pass, so it is.
2. The non-string branch. It returns `False` before the string checks, so the function never raises on bad types.
3. The `IsValidTests` list. The `'/a b'` valid case is there to show that spaces are allowed. It is a judgment call, not from the ticket.

## Open items

- `.sous/scripts/tests.sh` still needs its last line changed to the real test command. Until then, the script does not test anything.
- The wrap-up notes say the decide step found the scripted blocker ("No test checks `/a~`") to be false and shipped with no blockers. This summary agrees: the case is tested.
