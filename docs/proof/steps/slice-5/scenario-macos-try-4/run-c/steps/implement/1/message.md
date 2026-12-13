Implemented is_valid(pointer) per plan, committed as 06068e0 on sous/20261212-191529-8369.

Changes:
- jsonpointer.py: _RE_VALID_POINTER = r'(?:/(?:[^~]|~[01])*)?' and is_valid(pointer), placed before pairwise. It returns isinstance(pointer, str) and fullmatch, so non-string input returns False and nothing raises. Docstring has two doctests.
- tests.py: is_valid added to the import. New IsValidTests class (5 tests) placed before DocExampleTests: valid list, invalid list, non-str inputs, and a consistency check that JsonPointer constructs for valid strings and raises JsonPointerException for invalid ones.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool.

Tests run:
- python3 -m unittest tests.IsValidTests: failed on import before the implementation (red), then 5 passed (green).
- python3 -m unittest and python3 tests.py: 109 tests, OK.
- python3 -m doctest jsonpointer.py: passes.
- sh .sous/scripts/tests.sh: OK (runs unittest). The script is not executable, so I ran it with sh. The file mode is unchanged.
- git diff --check: clean.
- Not run: mypy, since it is not installed. The stub was checked by reading it.