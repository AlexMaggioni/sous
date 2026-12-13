# Summary: add `is_valid(pointer)` to jsonpointer.py

## What changed

- `jsonpointer.py`: new `is_valid(pointer)` at the end of the module. It returns `True` when the input is a `str` that is either empty or starts with `/` and has every `~` followed by `0` or `1`. It returns `False` for everything else, including non-string input. It does not raise. The check is one `re.fullmatch` on `/(?:[^~]|~[01])*`. The docstring includes doctests.
- `tests.py`: `is_valid` is imported, and a new `IsValidTests` class covers:
  - valid pointers (`""`, `"/"`, `"//"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"/ "`, `"/a%20b"`)
  - invalid pointers (`"foo"`, `" /a"`, `"/a~"`, `"/~"`, `"/a~2"`, `"/a~x"`, `"~0"`)
  - non-string input (`None`, `1`, `b"/a"`, `["/a"]`) returning `False`
  - `test_decide_asked_for_this`, which checks `is_valid('/a~') is False`. The first decide pass asked for it, and the implement step added it.
- Commits on `sous/20261212-194051-1609`:
  - `cb733b6` Add is_valid() to check JSON pointer syntax
  - `44fe46d` Test is_valid rejects a dangling tilde
- Also on the branch from setup (`33f2727`): `.sous/` workflows, agents, and `tests.sh`. These are run configuration, not part of the feature.

## How it was tested

- `python3 -m unittest tests` runs 108 tests, all passing (re-run during wrap-up).
- The last-tests script output shows the same 108 tests passing.
- `.sous/scripts/tests.sh` still only runs `git diff --check` and does not run the Python tests. Its last line should be replaced with the test command. This is noted for the reviewer and is not changed here.

## What the reviewer should look at first

1. The regex in `is_valid`: `/(?:[^~]|~[01])*` on `/` followed by anything except `~`, or a `~` followed by `0` or `1`. Confirm it matches the ticket's rule and that newlines or other characters are handled as the ticket intends. `re.fullmatch` does not let `$` match before a trailing newline, so `"/a\n"` is treated as valid.
2. The type check: non-`str` input returns `False`. The ticket did not say this explicitly. It follows from "never raises" and "returns False otherwise".
3. The `.sous/scripts/tests.sh` placeholder, which does not run the suite.
