# Test review: is_valid(pointer) (commit 2e6d2e4)

Every behavior in plan/plan.md that is a behavior has a test in tests.py (IsValidTests, plus the doctests in the docstring, which load_tests runs):

- Empty string valid: test_valid_pointers (`''`).
- Leading "/" required: test_invalid_pointers (`'foo'`, `'x/'`, `' /a'`, `'~0/a'`).
- "~" must be followed by 0 or 1: test_valid_pointers (`'/~0'`, `'/~1'`, `'/~01'`), test_invalid_pointers (`'~'`, `'/~'`, `'/a~'`, `'/~2'`, `'/~a'`, `'/a~/b'`, `'/a\n~'`).
- "/" inside a token accepted: `'//'` and `'/a/b~0c~1d'` in test_valid_pointers.
- Newline is an ordinary character: `'/a\n'` in test_valid_pointers.
- Non-string input returns False and does not raise: test_non_string_input_returns_false (None, 1, bytes, list, dict, object()).
- Consistency with the existing parser: test_valid_pointers_are_accepted_by_JsonPointer.

Not behaviors, so no test is expected:
- The stub line in jsonpointer-stubs/__init__.pyi is not exercised by the suite. Only a type checker or stubtest would check it. The plan's own check for it is a parse, which the suite does not run.
- The plan's git status check is a process step, not a behavior.

No blockers.
