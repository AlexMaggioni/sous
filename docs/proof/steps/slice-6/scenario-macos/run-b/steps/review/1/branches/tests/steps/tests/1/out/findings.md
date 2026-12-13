No blockers.

Every behavior in plan/plan.md has a test in IsValidTests (tests.py, commit f0f1116):
- Valid list (tests.py, VALID): '', '/', '/foo', '/foo/0', '//', '/ ', '/\xee', '/a~0b', '/a~1b', '/~0~1', '/~01'. All checked by test_valid_pointers.
- Invalid list (tests.py, INVALID): 'foo', ' /a', '/a~', '/a~2', '/a~x', '~0', '/~', '/a/b~'. All checked by test_invalid_pointers.
- Non-string inputs return False without raising: None, 0, b'/a', ['/a'], object(). Checked by test_non_strings_return_false.
- Agreement with JsonPointer construction: test_agrees_with_jsonpointer.
- Doctests in is_valid's docstring run through load_tests.

Not blockers (outside the plan, optional):
- A newline inside a pointer, such as '/a\n', is untested. The regex accepts it, which matches the ticket's wording.
- A str subclass is untested. It goes through isinstance and is accepted.
- '/~00' is untested. It takes the same branch as '/~01'.
