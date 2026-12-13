Implemented plan steps 1, 2, 3 and 5 and committed them as 03b8811 on sous/20261212-194459-23a5.

Changes:
- jsonpointer.py: is_valid(pointer), placed after resolve_pointer. Non-str returns False. Otherwise re.fullmatch(r'|/(?:[^~]|~[01])*'). It never builds a JsonPointer, so it cannot raise. Docstring has doctests.
- jsonpointer-stubs/__init__.pyi: def is_valid(pointer: object) -> bool.
- tests.py: is_valid added to the import, and a new IsValidTests class after WrongInputTests with test_valid, test_invalid, test_non_string_returns_false and test_agrees_with_jsonpointer.

Ran: python3 -munittest (108 tests, OK). python3 -munittest tests.IsValidTests -v (4 tests, OK). python3 -c doctest.testmod(jsonpointer) (34 attempted, 0 failed). git diff --check (clean).

Plan step 4 (test_decide_asked_for_this) is not added yet. It applies only if decide asks for it.