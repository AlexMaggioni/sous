# Test review: is_valid (commit 917b6f8)

Scope: the tests added in `tests.py` (`IsValidTests`, lines 1071-1104) against the plan in `plan.md`. No project file was changed.

## Missing tests

1. **Valid escape at the end of the pointer is not tested.** `tests.py:1073-1076` (`VALID`). The list has `/a~0b` and `/a~1b` (escape in the middle), but no pointer that ends in `~0` or `~1`, such as `/a~0` or `/a~1`. The regex has to accept the escape at the string end. An off-by-one in the pattern would pass the current tests. Why it matters: this is the boundary of the rule "every `~` is followed by `0` or `1`".

2. **Two escapes in a row, the second being `0`, is not tested.** `tests.py:1073-1076`. `/~01` is covered, but `/~00` (a `~0` escape followed by a literal `0`) and `~0~1` style runs are not. Why it matters: these check that the matcher does not consume the wrong character when escapes are adjacent.

3. **Invalid `~` at the very start after a valid part is only partly covered.** `tests.py:1077-1079` (`INVALID`). `/~` and `/foo~` are covered, but no case has a bad escape after a good one, such as `/a~0~` or `/a~1~2`. Why it matters: it checks that a valid escape earlier in the string does not hide a later bad `~`.

4. **The "never raises" claim is only checked for a fixed set of non-str values.** `tests.py:1091-1095`. The test covers `None`, `int`, `bytes`, `list`, `dict`, and `JsonPointer`. It does not cover a `str` subclass, which the `isinstance` check accepts, or a value whose `__class__` lies. Why it matters: the docstring says "Never raises" with no qualifier. This is a minor gap, and it is a judgment call whether it is a blocker.

5. **The stub change has no test.** `jsonpointer-stubs/__init__.pyi`, line added for `is_valid`. Plan step 2 checks it only with an `ast.parse`, which does not check the signature or that the name exists in the stub. Why it matters: a wrong signature in the stub would not fail any test. This is a gap in the plan's own test step, not a behavior bug.

## Blockers

None of the gaps above is a blocker on its own. Gaps 1 and 3 are the ones I would add before shipping, since they test the exact boundary of the rule the ticket states.

## Behaviors covered

- Empty string, leading `/`, `/` alone, trailing `/`, empty segments, and a mid-string valid escape are accepted.
- A missing leading `/`, a trailing `~`, a `~` followed by a non-`0`/`1` character, and a lone `~` are rejected.
- Non-str inputs return False.
- Agreement with `JsonPointer`'s parser for the listed valid and invalid cases.
- Doctests in the docstring are run by the module's `load_tests`.
