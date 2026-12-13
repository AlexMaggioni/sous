# Test review: is_valid (commit 0475879)

Scope: `tests.py` `IsValidTests` (lines 354-384) against the behaviors in plan.md. No file changed.

## Missing tests

No blockers.

Every behavior in plan.md has a test:

- Empty string is valid: `test_valid_pointers`.
- `"/"` is valid, and `"/"`-prefixed strings with well-formed `~0`/`~1` escapes are valid: `test_valid_pointers`.
- `"/~01"` and `"/~10"` are valid (escape followed by a digit): `test_valid_pointers`.
- Characters other than `~` and `/` are not checked (`"/ "`, `"//"`): `test_valid_pointers`.
- Strings not starting with `/` are invalid, including `"a"`, `"foo/bar"`, and `"~0"` (well-formed escape, no leading slash): `test_invalid_pointers`.
- A trailing `~` is invalid (`"~"`, `"/~"`, `"/a~"`): `test_invalid_pointers`.
- Escapes other than `~0`/`~1` are invalid (`"/~2"`, `"/~a"`, `"/a~/b"`, `"/a~~b"`): `test_invalid_pointers`.
- Non-string input returns False without raising (`None`, `0`, `1.5`, `b"/a"`, list, dict): `test_non_string_input_returns_false`.
- `is_valid` agrees with `JsonPointer` on valid strings and on invalid strings that start with `/`: `test_agrees_with_json_pointer_constructor`.

Optional, not in plan.md (non-blocking):

- A newline or other whitespace inside a pointer (for example `"/a\nb"`) is valid under the implementation's `[^~]` class. No test pins this.
- The "never raises" promise is tested only for built-in non-string types. No test covers a `str` subclass.
- The doctests in `jsonpointer.py` are run through `load_tests`, not through `tests.py`. They cover the docstring examples only.
