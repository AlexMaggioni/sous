# Plan: add is_valid(pointer) to jsonpointer.py

Context read: `jsonpointer.py` holds module-level functions (`set_pointer`, `resolve_pointer`, `pairwise`, and the string helpers `escape`/`unescape` at the end of the file, around line 443). `re` is already imported. `tests.py` uses `unittest.TestCase` classes (e.g. `PairwiseTests`) and imports names from `jsonpointer` at the top. `load_tests` adds the module doctests. `make test` runs `python3 -munittest`.

## Steps

1. **Add `is_valid` to `jsonpointer.py`.**
   - File changed: `jsonpointer.py`. Add the function after `unescape` at the end of the file.
   - Behavior: return `True` for `""`, or for a string that starts with `/` where every `~` is followed by `0` or `1`. Return `False` otherwise.
   - Never raises: return `False` when `pointer` is not a `str`.
   - Implementation: `return isinstance(pointer, str) and (pointer == '' or re.fullmatch(r'/(?:[^~]|~[01])*', pointer) is not None)`. `re.fullmatch` avoids the trailing-newline quirk of `$`.
   - Docstring with doctests for `''`, `'/foo/bar'`, `'a'`, and `'/a~'`. `load_tests` runs them.
   - Test: `python3 -munittest` passes, including the new doctests.

2. **Add tests to `tests.py`.**
   - File changed: `tests.py`. Add `is_valid` to the `from jsonpointer import ...` line. Add `class IsValidTests(unittest.TestCase)` after `PairwiseTests`.
   - Valid cases: `""`, `"/"`, `"//"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"/ "`, `"/a%20b"` (percent stays literal).
   - Invalid cases: `"foo"`, `" /a"`, `"/a~"`, `"/~"`, `"/a~2"`, `"/a~x"`, `"~0"`.
   - Non-string inputs `None`, `1`, `b"/a"`, `["/a"]` return `False` without raising. Loop with `subTest`.
   - Test: `python3 -munittest tests.IsValidTests -v` passes, and the full `python3 -munittest` stays green.

3. **Decide-requested test (only on decide's request).** If decide asks for `test_decide_asked_for_this`, add it to `IsValidTests` in `tests.py`, asserting `is_valid('/a~') is False`. Do not add it otherwise.

## Verification
- `python3 -munittest` passes (suite plus doctests).
- `python3 -munittest tests.IsValidTests -v` lists every case above.
- No other file changes.

## Choices and gaps
- `"/"` is valid (it names the key `""`).
- Non-string input returns `False` rather than raising `TypeError`, because the ticket says the function never raises.
- A regex is used for brevity. A character loop would behave the same.
