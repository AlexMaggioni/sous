Implemented is_valid per plan/plan.md, tests first, and committed on sous/20261212-191119-68a0 as 9dd0c61.

Changes:
- jsonpointer.py: is_valid(pointer). Returns False for non-str input, True for "", otherwise requires a leading "/" and no "~" that is not followed by 0 or 1 (regex ~(?![01]) also catches a lone trailing ~). Docstring has doctests. No raising path.
- tests.py: import is_valid; new class IsValidTests with valid cases, invalid cases (including "/a~" and "/a/b~"), non-string inputs, and a check that JsonPointer agrees with is_valid on those cases.
- jsonpointer-stubs/__init__.pyi: stub line def is_valid(pointer: object) -> bool.

Tests run:
- Before implementing: python3 -m unittest tests.IsValidTests failed with ImportError (red).
- After: python3 -m unittest -> 108 tests OK (includes doctests); tests.IsValidTests -v -> 4 tests OK.
- ast.parse of the stub OK; git diff --check clean.

Note for review: the test for "/a~" (lone trailing ~) is in IsValidTests.INVALID and asserted in test_invalid_pointers.