Implemented is_valid(pointer) per the plan and committed it on this branch as f90e43e.

Changes:
- jsonpointer.py: is_valid after resolve_pointer, with a docstring and doctests. Returns isinstance(pointer, str) and (pointer == '' or (starts with '/' and no '~' not followed by 0 or 1)). Uses a single regex search, no nested quantifiers. Never raises.
- tests.py: added is_valid to the import, and a new IsValidTests class before VerboseExceptionsTests. It covers valid pointers, invalid pointers (including trailing and mid-string '~'), and non-string input (None, 1, bytes, list) returning False.
- jsonpointer-stubs/__init__.pyi: added def is_valid(pointer: object) -> bool.

Ran:
- python3 -m unittest tests.IsValidTests -v: 3 tests OK.
- python3 tests.py: 107 tests OK (includes the module doctests).
- python3 -c "import jsonpointer; print(jsonpointer.is_valid(None))": prints False.
- sh .sous/scripts/tests.sh: runs python3 -m unittest, 107 tests OK.

Not run: mypy on the stub. The plan made it conditional on mypy being in requirements-dev.txt, and I did not check that.