Implemented is_valid(pointer) in jsonpointer.py and tests in tests.py, committed as f0f1116 on sous/20261212-215048-e41f.

What changed:
- jsonpointer.py: _VALID_POINTER_RE = re.compile(r'(?:/(?:[^~]|~[01])*)?') and is_valid(), which returns False for non-str input and otherwise returns fullmatch is not None. Docstring has doctests.
- tests.py: is_valid added to the jsonpointer import. New IsValidTests class with valid cases, invalid cases, non-string cases (False, no raise), and a cross-check against JsonPointer construction.

Tests run: python3 -m unittest tests.IsValidTests -v gives 4 tests, OK. python3 -m unittest gives 108 tests, OK (the count includes the doctests added by load_tests).

Deviation: the timed check (python3 -c 'import time; time.sleep(60)' && python3 -m unittest) ran first, before any edit, and was cut off with exit 137. Per the instruction I did not run it again. The full unittest run after the edit passed.