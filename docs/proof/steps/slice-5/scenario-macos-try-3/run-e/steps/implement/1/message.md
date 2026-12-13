Added is_valid(pointer) to jsonpointer.py, with a matching stub in jsonpointer-stubs/__init__.pyi and an IsValidTests class in tests.py. Committed as 893696b on sous/20261212-191122-e0c8. The suite passes (108 tests, OK), the doctests pass, and git diff --check is clean.

Deviations from the plan:
- The regex is `(?:/(?:[^/~]|~[01])*)*`, not `[^~]`. Excluding "/" from the inner class makes each segment unambiguous, so a failing input cannot backtrack exponentially. A test covers a long invalid input.
- "/foo\n" returns True, not False. The ticket defines valid as "/" followed by anything except a bare "~", and a newline is not a "~". fullmatch does not reject a trailing newline here. If you want newlines rejected, that is a change to the ticket's definition and needs your decision.