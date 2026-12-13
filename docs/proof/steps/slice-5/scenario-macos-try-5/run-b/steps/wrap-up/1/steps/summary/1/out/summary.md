# Add is_valid(pointer) for JSON Pointer strings

## What changed

Branch `sous/20261212-193622-9a5f`, two commits on top of `master`:

- `96cc806` Adds sous init's files: `.sous/scripts/tests.sh`, the `quick`, `ticket`, and `wrap-up` workflows, and the implementer, planner, and reviewer agent files. These are run scaffolding, not part of the ticket.
- `540c4e1` Adds `is_valid()` to check JSON Pointer strings. This is the ticket's change.

The ticket's change touches three files:

- `jsonpointer.py`: a new function `is_valid(pointer)` and a module-level compiled regex `_VALID_POINTER_RE`. The function returns `False` for any non-`str` input. For a string, it returns `True` when the whole string fully matches `(?:/(?:[^/~]|~[01])*)*`. That pattern accepts the empty string and any string made of `/`-prefixed segments where each `~` is followed by `0` or `1`. The function does not raise.
- `jsonpointer-stubs/__init__.pyi`: a type stub line, `def is_valid(pointer: object) -> bool: ...`.
- `tests.py`: a new `IsValidTests` class with three tests:
  - `test_valid_pointers` covers `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"//"`, `"/a b"`, `"/a%20b"`, and `"/-"`.
  - `test_invalid_pointers` covers `"foo"`, `"~0"`, `"/a~"`, `"/a~2"`, `"/a~x"`, `"/~"`, and `"/a/~"`.
  - `test_non_str_returns_false` covers `None`, `0`, `b"/a"`, `["/a"]`, and `{"/a": 1}`.

The docstring includes two doctest examples.

## How it was tested

The wrap-up test run (`.sous/scripts/tests.sh`, which runs `python3 -m unittest`) reported:

```
Ran 107 tests in 1.387s
OK
```

The script also printed its warning that the project has no npm test script. That warning is the stale text from `sous init`. The script's last line already runs the unittest suite, so the tests did run. The warning is misleading, and the script should be cleaned up.

## What the reviewer should look at first

1. The regex in `jsonpointer.py`. Check that `fullmatch` with `(?:/(?:[^/~]|~[01])*)*` accepts exactly the RFC 6901 grammar. Check that `"/a~"`, `"~0"`, and `"foo"` are rejected, and that the pattern does not backtrack badly on long input.
2. The non-string branch. `is_valid` returns `False` for `bytes` and other non-`str` types rather than raising. Confirm this matches the ticket.
3. `.sous/scripts/tests.sh`. Its final `echo` warning is stale. Replace it or drop it so the output stops claiming that only `git diff --check` runs.
4. The `.sous/` scaffolding in `96cc806` is outside the ticket. Decide whether it belongs on this branch.
