# Summary: add `is_valid(pointer)` to jsonpointer

Branch: `sous/20261213-025538-7f43` (2 commits on top of `master`)

## What changed

- **`jsonpointer.py`**: new `is_valid(pointer)`. It returns `True` when `pointer` is `""` or starts with `/` and every `~` is followed by `0` or `1`. Otherwise it returns `False`. Non-`str` input returns `False`. The check is one `fullmatch` against the regex `(?:/(?:[^~]|~[01])*)?`. The function never raises, and it does not need a document.
- **`jsonpointer-stubs/__init__.pyi`**: one line adding the `is_valid` stub.
- **`tests.py`**: new `IsValidTests` class with four tests:
  - valid pointers, including `""`, `/`, `//`, `/a\n`, `/~01`, `/0/-`
  - invalid pointers, including `foo`, `~`, `/~`, `/~2`, `/a~/b`, `~0/a`
  - non-string inputs (`None`, `1`, `bytes`, `list`, `dict`, `object()`) return `False`
  - every pointer that `is_valid` accepts is also accepted by `JsonPointer(...)` without raising
- **`.sous/`**: the sous init files (agents, `scripts/tests.sh`, `workflows/quick.yaml`, `workflows/ticket.yaml`, `workflows/wrap-up.yaml`), committed in the earlier commit `d318e1f`.

## How it was tested

- `python3 -m unittest` ran 108 tests, all OK (`last-tests` step, exit 0).
- Spot check with `python3 -I`: `is_valid('/a\n')` is `True` and `is_valid('/~2')` is `False`.
- The `tests.py` suite covers the new function. The existing `SpecificationTests` and the rest still pass.

## Known gap

- `.sous/scripts/tests.sh` still has the sous init placeholder as its last line. It only prints a warning and runs `python3 -m unittest`, so the test run above is real. Replace the placeholder line or drop it before relying on the script.

## What the reviewer should look at first

1. **The regex in `jsonpointer.py`**: `[^~]` also matches newline and other whitespace, so `/a\n` is valid. This is intended, since the ticket defines validity only by the `/` and `~` rules, but confirm it is the behaviour you want.
2. **Scope of "never raises"**: `is_valid` guards with `isinstance(pointer, str)`. Any other type returns `False`, so no exception escapes for ordinary inputs.
3. **The `.pyi` stub line**: check that the stub matches the signature.
4. **Doctests in the docstring**: they are not wired into `tests.py`, so they are only documentation unless someone runs `doctest` on the module.
