# Missing tests for the plan's behaviors

1. **Type stub declares `is_valid`.** Plan step 3 says to add `def is_valid(pointer: Any) -> bool: ...` to `jsonpointer-stubs/__init__.pyi` so type checkers see the function. No test in `tests.py` checks the stub. The only check the plan names is a one-off `ast.parse` of the stub, which is not part of the suite, so a later edit could drop the declaration and the suite would still pass. Gap: a test that reads the stub and finds `def is_valid`, or a type-check step in the suite.

Every other behavior in the plan is covered: the valid and invalid lists in step 2, the `'/a~/b'` case, the five non-string inputs, the `assertIs` checks, and the escape-followed-by-digits case added in bd704b5. The doctests in the `is_valid` docstring also run through `load_tests`.
