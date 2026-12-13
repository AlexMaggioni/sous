Implemented plan steps 1 and 2 and committed as cb733b6 on sous/20261212-194051-1609.

Changes:
- jsonpointer.py: added is_valid(pointer) at the end of the file. It returns False for non-str input, True for "", and otherwise checks re.fullmatch(r'/(?:[^~]|~[01])*'). It has a docstring with doctests.
- tests.py: added is_valid to the jsonpointer import and added class IsValidTests with three methods: valid pointers, invalid pointers, and non-string input returning False. Each uses subTest.

Tests run:
- Before the implementation, python3 -m unittest tests.IsValidTests failed with an import error, as expected.
- After it, python3 -m unittest passes: 107 tests, OK, including doctests.
- python3 -m unittest tests.IsValidTests -v passes all 3 tests.
- git diff --check is clean.

I did not add test_decide_asked_for_this, since decide has not asked for it yet. The working tree is clean.