# Test review: is_valid tests

No blockers.

Checked against plan/plan.md steps 1 and 2:
- Valid list (`''`, `'/'`, `'/foo'`, `'/foo/0'`, `'/a~0b'`, `'/a~1b'`, `'/~01'`, `'//'`, `'/ '`, `'/c%d'`): covered by `IsValidTests.test_valid_pointers`.
- Invalid list (`'foo'`, `'~0'`, `'/~'`, `'/~2'`, `'/a~'`, `'/a~x'`, `'/~/'`, `'/a/b~'`): covered by `test_invalid_pointers`, and again against the constructor in `test_invalid_pointers_raise_in_constructor`.
- Non-str inputs return False without raising (`None`, `0`, `b'/foo'`, `['/foo']`, `object()`): covered by `test_non_string_input_returns_false`.
- Constructor agreement for valid strings: covered by `test_valid_pointers_construct`.
- Doctests in `is_valid` (`''` and `'/a~2'`): run through `load_tests`, not by a new test.

Not covered, all minor (not blockers):
- No test that a string with `/` but no leading `/` in the middle (e.g. `'a/b'`) is False. `'foo'` covers the no-slash case only.
- No test that `is_valid` does not raise on a str subclass. The plan does not ask for one.
- Plan step 3 (stub `jsonpointer-stubs/__init__.pyi`) has no test. mypy was not run, so it is checked by reading only.
