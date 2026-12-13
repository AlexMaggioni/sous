No code change in this entry. I checked the decide blocker against the file and it does not hold.

- tests.py:357 lists '/a~' and '/a~/' in INVALID.
- tests.py:374-376, test_lone_tilde_at_end_is_invalid, asserts is_valid('/a~') and is_valid('/a~/') are False.
- Running is_valid on '/a~', '/a~/' and '/a~\n' returns False for each.
- `python3 -m unittest` runs 111 tests and passes.
- `git status` is clean. The branch head is still f380f29, the commit from entry 1, so there was nothing new to commit.

The tests stay as they are. Please review the branch as it stands at f380f29.