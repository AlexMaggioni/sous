Implemented is_valid(pointer) per plan, committed as 5ede48d on sous/20261212-215048-c357.

Changes:
- jsonpointer.py: is_valid placed between resolve_pointer and pairwise. Returns False for non-str input, True for '', False if the string does not start with '/', otherwise checks JsonPointer._RE_INVALID_ESCAPE. Docstring has doctests.
- tests.py: is_valid added to the import, and IsValidTests added after PairwiseTests with three methods: valid pointers, invalid pointers, and non-str inputs.

Ran:
- python3 -m doctest -v jsonpointer.py: passes.
- python3 tests.py IsValidTests -v: ran with the suite; the full run passed.
- sh .sous/scripts/tests.sh (python3 -m unittest): Ran 107 tests, OK.
- git diff --check: clean.

Only jsonpointer.py and tests.py changed.