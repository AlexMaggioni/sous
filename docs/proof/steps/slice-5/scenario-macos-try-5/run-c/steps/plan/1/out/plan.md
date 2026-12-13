# Plan: add `is_valid(pointer)` to jsonpointer.py

Context read: `jsonpointer.py` (module-level functions `set_pointer`, `resolve_pointer`, `pairwise`, `escape`, `unescape`; `JsonPointer` class uses `_RE_INVALID_ESCAPE = '(~[^01]|~$)'`). `tests.py` has unittest classes (`SpecificationTests`, `WrongInputTests`, ...) and `load_tests` that runs doctests of `jsonpointer`. `jsonpointer-stubs/__init__.pyi` declares the public functions, so the stub gets the new signature too.

1. **Add `is_valid` to `jsonpointer.py`.** Place it after `unescape` at the end of the module-level functions, or next to `resolve_pointer`.
   - Signature: `def is_valid(pointer) -> bool`.
   - Behavior: return `False` if `pointer` is not a `str`. Return `True` if `pointer == ""`. Otherwise require `pointer.startswith("/")` and that no `~` is followed by anything other than `0` or `1`, including a trailing `~`. Use the existing `JsonPointer._RE_INVALID_ESCAPE` pattern or an equivalent regex, so the rule matches the class.
   - Never raise: wrap in a `try/except Exception` returning `False`, or rely on the type check plus a regex search, which cannot raise on a str.
   - Add a docstring with two or three doctest examples (`''`, `'/a/~0~1'`, `'/a~2'`, `'a'`), which `load_tests` runs automatically.
   - Test: `python -m doctest` or `python tests.py` runs the new doctests.

2. **Update `jsonpointer-stubs/__init__.pyi`.** Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`.
   - Test: `python -m mypy jsonpointer-stubs` if mypy is in `requirements-dev.txt`; otherwise verify by reading the file.

3. **Add a test class `IsValidTests(unittest.TestCase)` in `tests.py`.** Import `is_valid` in the existing `from jsonpointer import ...` line. Cover:
   - valid: `""`, `"/"`, `"/foo"`, `"/foo/0"`, `"/a~0b"`, `"/a~1b"`, `"/~0~1"`, `"//"`.
   - invalid: `"foo"` (no leading slash), `"/a~"` (trailing tilde), `"/a~2"`, `"/a~x"`, `"~0"`, `"/a/~"`.
   - non-string inputs (`None`, `1`, `b"/a"`, `[]`) return `False` and do not raise.
   - Test: `python tests.py IsValidTests -v`.

4. **Run the full suite.** `python tests.py` (or the repo's `tests.sh`) must pass, with no existing test changed.

Assumptions: "is a string" means `isinstance(pointer, str)`. Non-str input returns False, since the ticket says "the string". No changes to `JsonPointer` behavior.
