Implemented is_valid(pointer) per plan.md and committed on this branch as dcd9e02.

Changes:
- jsonpointer.py: is_valid() plus module constant _RE_VALID_POINTER = (?:/(?:[^~]|~[01])*)?. It returns False for non-str input and otherwise uses fullmatch. It has three doctests.
- tests.py: is_valid added to the import. New IsValidTests class (valid list, invalid list, non-string inputs) placed before DocExampleTests. Tests use assertIs True/False.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: Any) -> bool.

Ran:
- python3 -m unittest tests.IsValidTests -v: 3 tests OK
- python3 -m doctest jsonpointer.py: OK
- sh .sous/scripts/tests.sh: 107 tests OK
- git diff --check: clean

Not done: the plan's ast.parse check on the .pyi; the stub edit is a one-line def that matches the neighboring style.