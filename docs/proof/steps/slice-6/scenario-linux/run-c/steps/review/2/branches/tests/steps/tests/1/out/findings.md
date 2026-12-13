No blockers.

Every behavior in plan/plan.md step 3 (valid, invalid, non-string, and JsonPointer consistency cases) has a test in tests.py IsValidTests; python3 -munittest runs 109 tests, OK. Not a missing test: the stub line in jsonpointer-stubs/__init__.pyi and the docstring doctests, which are checked by reading and load_tests. Optional, outside the plan: no test asserts that a valid escape ending the string, such as '/a~0', returns True.
