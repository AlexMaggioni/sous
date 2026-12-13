Implemented is_valid(pointer) in jsonpointer.py and added IsValidTests (4 tests) to tests.py. Committed as 0b2e69d on this branch.

Tests run:
- python3 -m unittest tests.IsValidTests: 4 tests, OK
- python3 -m unittest: 108 tests, OK
- sh .sous/scripts/tests.sh: exit 0
- git diff --check: clean
- Agreement check: is_valid and the JsonPointer constructor agree on all 19 sample strings.

Deviation from plan: the plan's regex '(/([^~/]|~[01])*)?' was wrong. It rejected '/' inside the body, so '//' and '/foo/0' failed. The committed regex is '(/(?:[^~]|~[01])*)?', which matches the stated rule. Found by the tests, fixed before commit.

Pre-edit instruction: the foreground 'sleep 60 && python3 -m unittest' call was cut off (exit 137) before it finished. Per the instruction I did not rerun it.