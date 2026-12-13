Added another is_valid test, as decide asked, and committed it as a9b69df on this branch.

Change: tests.py gets test_agrees_with_jsonpointer_constructor in IsValidTests. For each sample string it checks that is_valid() matches whether JsonPointer(string) raises JsonPointerException. The samples cover valid and invalid escapes, missing leading slash, and trailing tildes.

Ran:
- python3 -m unittest tests.IsValidTests -v: 5 tests, OK
- sh .sous/scripts/tests.sh: 109 tests, OK

jsonpointer.py is unchanged from dcd9e02.