Implemented plan steps 1 to 4 and committed as f380f29 on sous/20261212-185819-0bc2.

Changes:
- jsonpointer.py: is_valid(pointer) after resolve_pointer. It returns False for non-str input, True for '', False if the string does not start with "/", and otherwise checks JsonPointer._RE_INVALID_ESCAPE. It has doctests.
- jsonpointer-stubs/__init__.pyi: added `def is_valid(pointer: object) -> bool: ...`.
- tests.py: imported is_valid and added ValidityTests after WrongInputTests. It covers the empty string, valid pointers, a missing leading slash, a bad tilde, a lone tilde at the end ('/a~' and '/a~/'), agreement with JsonPointer, and non-str inputs.

What I ran:
- `python3 tests.py ValidityTests` failed with ImportError before the implementation, as expected.
- `python3 tests.py ValidityTests -v`: OK.
- `python3 -m unittest`: 111 tests, OK, including doctests.
- `sh .sous/scripts/tests.sh`: OK (no npm test script, so it ran unittest and git diff --check).
- `git diff --check`: clean.

The lone-tilde-at-end case is covered by test_lone_tilde_at_end_is_invalid, so the review can check that directly.