Implemented is_valid(pointer) in jsonpointer.py, after resolve_pointer, with a docstring and doctests. It returns False for non-strings, True for "", False when the string does not start with "/", and otherwise checks that no "~" is followed by anything other than 0 or 1 (including a trailing "~"). It has no exception path.

Added IsValidTests to tests.py (5 tests: empty string, valid pointers including "/a~01", missing leading slash, bad escapes, non-string inputs) and imported is_valid. I wrote the tests first and confirmed they failed with an import error before implementing.

Ran: python3 -munittest tests.IsValidTests -v (5 OK), python3 -m doctest jsonpointer.py (OK), python3 -munittest (109 OK), sh .sous/scripts/tests.sh (exit 0; it only runs git diff --check since the project has no npm test script).

Committed on sous/20261212-194052-3bdf as 5a87e43. The working tree is clean.