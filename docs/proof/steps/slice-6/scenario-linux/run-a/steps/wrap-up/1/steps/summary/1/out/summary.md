# Summary: add `is_valid(pointer)` to jsonpointer.py

Branch: `sous/20261213-025538-65c6` (3 commits on top of master).

## What changed

- **`jsonpointer.py`**: new `is_valid(pointer)`.
  - Returns True when the input is `""` or starts with `/` and every `~` is followed by `0` or `1`. Otherwise False.
  - Non-string input returns False, so the function never raises.
  - Implemented as a module-level compiled regex, `_RE_VALID_POINTER = re.compile(r'|/(?:[^~]|~[01])*')`, used with `fullmatch`. Each character is consumed by exactly one alternative, so there is no nested quantifier and no catastrophic backtracking.
  - Docstring includes doctests for `''`, `'/a/b~0~1'`, `'/a~'`, `'foo'` and `None`.
- **`jsonpointer-stubs/__init__.pyi`**: added `def is_valid(pointer: object) -> bool: ...`.
- **`tests.py`**: `is_valid` imported; new `IsValidTests` class with:
  - `test_valid`: valid pointers, including `/`, `/~01`, `/a/b//c`, and whitespace and newline inside segments.
  - `test_invalid`: `/a~`, `/a~2`, `/a~~0`, `~0`, `foo`, `/a~x`, `~`, `' /a'`.
  - `test_non_strings_return_false`: None, 0, bytes, list, object().
  - `test_decide_asked_for_this`: `is_valid('/a~')` is False. Added because the decide step asked for it on entry 1.
  - `test_long_invalid_input_is_fast`: 5000 slashes followed by `~`, to guard against regex backtracking.
- **`.sous/`**: sous workflow, agent and script files added by `sous: init`. Not part of the library.

## How it was tested

- `python3 tests.py` (run through `.sous/scripts/tests.sh`): **109 tests, OK**. This count includes the `load_tests` doctests for `jsonpointer` and the existing tutorial doc suite.
- `git diff --check master..HEAD` (excluding `.sous/`): clean.
- Manual spot check with `python3 -I`: `is_valid('')` True, `'/a~'` False, `'/a~0'` True, `None` False.

Note: the test script step warned that `.sous/scripts/tests.sh` still has a placeholder last line. The tests did run (109 OK), so the run passed, but that script should be checked before reuse.

## What the reviewer should look at first

1. **Regex in `jsonpointer.py`** (`_RE_VALID_POINTER`). Confirm that `|/(?:[^~]|~[01])*` with `fullmatch` matches the spec exactly. The empty alternative handles `""`, and `[^~]` deliberately allows any other character, including newlines.
2. **`test_decide_asked_for_this`**. It duplicates the `/a~` case already in `test_invalid`. It exists only because the decide step sent the work back once, so it can be dropped if the reviewer prefers less redundancy.
3. **Stub signature**. `pointer: object` is used in the `.pyi` so the stub accepts any value, which matches the "never raises" contract.
