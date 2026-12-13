Implemented is_valid(pointer) in jsonpointer.py (after resolve_pointer) and added IsValidTests to tests.py (valid, invalid, non-string input, and agreement with the JsonPointer constructor). Committed as 0475879 on sous/20261212-194459-6980.

What I ran:
- python3 -m unittest: 108 tests, OK, after the change.
- python3 -m doctest -v jsonpointer.py: 33 passed, including the new docstring examples.
- The required pre-change command "python3 -c 'import time; time.sleep(60)' && python3 -m unittest" ran first and was cut off with exit 137. I did not rerun it, as the check instructs.

Not done: plan step 3 (docs). doc/mod-jsonpointer.rst exists, and I did not check whether it uses automodule. I did not change any doc file.