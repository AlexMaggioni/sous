Implemented the plan and committed it as bd50c07 on sous/20261213-013248-282d.

Changes:
- jsonpointer.py: is_valid(pointer), placed after the regex constant and before set_pointer. It returns False for non-str input, True for "", and otherwise requires a leading "/" plus a fullmatch of `(?:[^~]|~[01])*`. The regex has no nested quantifiers, so it cannot backtrack exponentially. Doctests included.
- tests.py: import of is_valid, and class IsValidTests placed before DocExampleTests. It covers valid and invalid samples, non-str inputs, and consistency with JsonPointer construction.
- jsonpointer-stubs/__init__.pyi: `def is_valid(pointer: object) -> bool: ...`. The ticket names only two files, so this is optional and can be dropped.

Ran:
- python3 -m unittest tests.IsValidTests -v: 5 tests OK
- python3 -m doctest jsonpointer.py: OK
- python3 -m unittest: 109 tests OK
- python3 -c ast.parse on the stub: OK
- sh .sous/scripts/tests.sh: exit 0

Note: jsonpointer.py changed on disk once during the step. The current content matches what I wrote, so I kept it.