# Test review of 94a1087 (is_valid)

No blockers.

Every behavior in plan/plan.md is covered:
- Valid pointers, including '' and '//': IsValidTests.test_valid.
- Invalid pointers (no leading slash, bad or trailing tilde): IsValidTests.test_invalid.
- Non-strings return False without raising: test_non_strings_return_false.
- Agreement with JsonPointer's constructor: test_agrees_with_constructor.
- Doctests in is_valid run through load_tests (doctest.DocTestSuite(jsonpointer)).

Minor, not blockers: no test for a str subclass or for a pointer ending in ~1 with no following segment (e.g. '/a~1').
