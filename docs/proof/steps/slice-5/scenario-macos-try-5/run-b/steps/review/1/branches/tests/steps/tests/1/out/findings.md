# Test review: is_valid() (commit 540c4e1)

No blockers.

Every behavior in plan.md has a test:

- Empty string is valid: `IsValidTests.test_valid_pointers` (`""`).
- A string must start with "/": `test_invalid_pointers` (`"foo"`, `"~0"`).
- Every "~" must be followed by "0" or "1": valid `"/a~0b"`, `"/a~1b"`, `"/~0~1"`; invalid `"/a~"`, `"/a~2"`, `"/a~x"`, `"/~"`, `"/a/~"`.
- Empty segments and spaces are allowed: valid `"//"`, `"/a b"`.
- Non-str input returns False: `test_non_str_returns_false` (`None`, `0`, `b"/a"`, `["/a"]`, `{"/a": 1}`).
- The bool return type is checked: `assertIs` in all three tests.
- The doctests in the docstring run through `load_tests` (`doctest.DocTestSuite(jsonpointer)`).

Non-blocking observations (not plan behaviors):

- The stub `jsonpointer-stubs/__init__.pyi` has no test. Plan step 2 only asks for a parse check and an optional mypy/pyright run, so this is outside the plan's required behaviors.
- Newlines are accepted: `is_valid('/a\n')` returns True, because `[^/~]` matches a newline. The plan does not say what should happen here, and no test pins it. If that is not intended, add a case and fix the regex.
- A trailing slash is accepted: `is_valid('/a/')` returns True. This matches the RFC 6901 rule that empty segments are valid, and it is covered by `"//"`.
