Addressed the decide blocker and the test review findings. Committed as ae6abac on sous/20261212-193622-ee3f.

- Blocker "Add one more test of is_valid": added test_only_character_after_tilde_is_checked, test_str_subclass_is_valid, and test_stub_declares_is_valid (also covers the stub finding).
- Skip decorator: moved the skipUnless(hasattr(sys, 'get_int_max_str_digits')) back above PairwiseTests. IsValidTests is no longer decorated and runs unconditionally.
- Missing cases: "/a~0~" and "/a~/b" are added to the invalid list in test_invalid_pointers. "/a~01" is True in the new tilde test.
- Stub: no mypy or flake8 in this environment (neither module is installed). Instead, test_stub_declares_is_valid parses jsonpointer-stubs/__init__.pyi with ast and checks the parameter name, the object annotation, and the bool return type.

Tests run:
- python3 -m unittest: 111 tests, OK.
- python3 -m unittest -v tests.IsValidTests: 7 tests, OK.
- python3 -m unittest -v tests.PairwiseTests: OK.
- sh .sous/scripts/tests.sh: OK.
- git diff --check: clean.

I did not change jsonpointer.py in this entry.