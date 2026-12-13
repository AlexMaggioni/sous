Implemented is_valid(pointer) in jsonpointer.py, committed as be38176 on sous/20261212-193624-fa9a.

What changed:
- jsonpointer.py: is_valid uses a compiled regex, /(?:[^~]|~[01])*, after an empty-string check. Non-str input returns False. A try/except returns False so it never raises. Includes a docstring with two doctests.
- tests.py: new IsValidTests class with valid cases, invalid cases, and non-string inputs. is_valid added to the existing jsonpointer import. No existing tests changed.
- jsonpointer-stubs/__init__.pyi: added the is_valid signature.

Verification: the new tests failed before the implementation. After it, python3 -m unittest passes (107 tests), doctests pass (30), and git diff --check is clean. tests.sh passes.

Choices: non-string input returns False rather than raising, to satisfy "never raises". Newlines are not special-cased. They count as ordinary characters, as the ticket's definition implies.