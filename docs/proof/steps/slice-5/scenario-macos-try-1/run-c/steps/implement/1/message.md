Implemented the is_valid ticket and committed it as 30f1b9c on sous/20261212-185819-b996.

Changes:
- jsonpointer.py: is_valid(pointer), placed after resolve_pointer. Non-str returns False. The empty string returns True. Other strings must start with "/" and match the regex (?:[^~]|~[01])* with fullmatch. Docstring has doctests.
- tests.py: IsValidTests (4 tests: valid pointers, invalid pointers, non-string inputs, never raises). is_valid is added to the existing import line.

What I ran:
- python3 -m unittest tests.IsValidTests -v: 4 tests, OK.
- python3 -m doctest jsonpointer.py: passes.
- python3 tests.py (full suite): 108 tests, OK.
- sh .sous/scripts/tests.sh: exit 0. The project has no npm test script, so this only runs git diff --check (plus the unittest run shown in that script).
- python3 -c "import jsonpointer as j; print(j.is_valid(None), j.is_valid(3))": prints "False False".
- git diff --check: clean.

Notes: a sed -i edit failed on macOS, so the file was never changed by it. The tests use is_valid directly, so that did not matter. tests.py takes no test-name arguments, so I ran the new class through unittest instead.