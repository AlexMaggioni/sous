# Summary: add `is_valid(pointer)` to jsonpointer

Branch: `sous/20261213-013248-f4b8` (base `master`)

## What changed

Commit `996a576` "Add is_valid() to check JSON Pointer strings":

- **`jsonpointer.py`**: new function `is_valid(pointer)`.
  - Returns `True` for `""` or a string starting with `/` in which every `~` is followed by `0` or `1`. Returns `False` otherwise.
  - Non-`str` input returns `False`, so the function never raises.
  - Implemented as one `re.fullmatch(r'(?:/(?:[^~]|~[01])*)?', pointer)` check. `fullmatch` avoids the `$`-before-newline pitfall, so `"/foo\n"` is correctly rejected.
  - Has doctests for the main cases.
- **`jsonpointer-stubs/__init__.pyi`**: added the type stub `def is_valid(pointer: object) -> bool`.
- **`tests.py`**: imports `is_valid` and adds `IsValidTests` with four tests:
  - valid pointers (including `""`, `"/"`, `"//"`, `"/~0~1"`, non-ASCII);
  - invalid strings (`"foo"`, leading space, dangling `~`, `~2`, `~x`, newline);
  - non-string inputs (`None`, `0`, `bytes`, `list`, `JsonPointer`) return `False`;
  - consistency check: strings `is_valid` accepts construct a `JsonPointer` without error, and strings it rejects raise `JsonPointerException`.

Commit `bf4533f` (sous init, already on the branch) adds `.sous/` workflow, agent, and script files, including `.sous/scripts/tests.sh`. It is not part of the feature.

## How it was tested

- `python3 -m unittest` in the worktree: **108 tests, OK**. This includes the 4 new `IsValidTests` methods and the doctests loaded through `load_tests`.
- The last `last-tests` step printed the notice that `.sous/scripts/tests.sh` only runs `git diff --check` for projects without an npm test script. Its final line still falls back to `python3 -m unittest`, which is what ran here. The notice is a prompt to edit the script, not a failure.

## What the reviewer should look at first

1. **The regex in `is_valid`** (`jsonpointer.py`): confirm it matches the RFC 6901 grammar as the ticket states it. The `[^~]` branch also accepts `/` and any other character, which is intended.
2. **Non-string handling**: the ticket says "never raises". Any non-`str` returns `False`. `bytes` is not decoded, so `b"/foo"` returns `False`.
3. **`tests.sh`**: it still has the template comment and the "replace the last line" notice. Either replace it with the real command or accept the fallback.
4. **Stub**: the `.pyi` signature takes `object`, which is wider than the `str` the docstring describes. This is deliberate, to match "never raises".

## Not verified in this step

- The implement-step check (`sleep 60 && python3 -m unittest` before any file change) was not run in this wrap-up step. It is not visible in the branch's commits, so I can't confirm it from here.
