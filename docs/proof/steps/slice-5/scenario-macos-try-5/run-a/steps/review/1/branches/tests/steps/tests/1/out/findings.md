# Test review: is_valid(pointer), entry 1

## Blockers

No blockers.

Every behavior in plan/plan.md that has a test is covered by one in `IsValidTests` (tests.py, in the sous/20261212-193621-296a worktree). I ran `python3 -m unittest tests.IsValidTests` there: 5 tests, OK.

## Coverage of the plan's behaviors

- Valid pointers (`''`, `/`, `/foo`, `/foo/0`, `/a~0`, `/a~1`, `/a~0~1b`, `//`, `/a b`, `/%20`, `/\xee`): `test_valid_pointers`.
- Invalid pointers (`a`, `foo/bar`, `/a~`, `/a~2`, `/a~x`, `~0`, `/~`, `/a~/b`): `test_invalid_pointers`.
- Non-string input returns False (`None`, `1`, `b'/a'`, `['/a']`): `test_non_string_input_returns_false`.
- Agreement with `JsonPointer` on the escape rule: `test_agrees_with_jsonpointer`.
- Doctests in `is_valid`: collected through `load_tests`.

## Non-blocking gaps (not in the plan, not required by the ticket)

- Control characters are accepted: `is_valid('/a\nb')` and `is_valid('/\x00')` return True. RFC 6901 allows them, so this is correct, but no test pins it.
- A `str` subclass returns True. No test covers it.
- The stub line `def is_valid(pointer: object) -> bool: ...` is not checked by any test. Plan step 2 says to run mypy if the project has it configured. The implementer did not report running it.
- "Never raises" is tested only through the non-string inputs. No test uses a str input that could make the regex fail, and none can with `re.fullmatch` on a str.

## Scope note

The working tree of this review worktree (at 96cc806) has no changes. The implementation and tests are uncommitted in the sous/20261212-193621-296a worktree, so I read them there and changed no file.
