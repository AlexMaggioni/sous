# Plan: add is_valid(pointer) to jsonpointer.py

Context read: jsonpointer.py (module-level helpers `set_pointer`, `resolve_pointer`, `pairwise`, `escape`, `unescape`; `JsonPointer._RE_INVALID_ESCAPE` already encodes the escape rule), tests.py (unittest classes such as `SpecificationTests`, plus `load_tests`, which adds the jsonpointer doctests), jsonpointer-stubs/__init__.pyi (type stub that mirrors the public API).

Rule: a value is valid when it is a str that is either "" or starts with "/" and whose every "~" is followed by "0" or "1". Anything else, including non-str input, returns False. The function never raises.

1. Edit jsonpointer.py. Add `is_valid(pointer)` after `resolve_pointer`. Body: an `isinstance(pointer, str)` check, then a match of a precompiled module-level pattern such as `(?:/(?:[^/~]|~[01])*)*` with `fullmatch`, returning a bool. Add a docstring with two doctests (`is_valid('/a~1b')` is True, `is_valid('/a~2')` is False). Files changed: jsonpointer.py. Test: `python3 -m unittest` runs the doctests through `load_tests`; the new doctests must pass.

2. Edit jsonpointer-stubs/__init__.pyi. Add `def is_valid(pointer: object) -> bool: ...` next to `resolve_pointer`. Files changed: jsonpointer-stubs/__init__.pyi. Test: `python3 -c "import ast; ast.parse(open('jsonpointer-stubs/__init__.pyi').read())"` succeeds. If requirements-dev.txt configures mypy or pyright, run it on the stub.

3. Edit tests.py. Import `is_valid` in the existing `from jsonpointer import ...` line and add a `IsValidTests` unittest class before `load_tests`. Cases:
   - valid: "", "/", "/foo", "/foo/0", "/a~0b", "/a~1b", "/~0~1", "//" (empty segments are allowed), "/a b".
   - invalid: "foo" (no leading slash), "/a~", "/a~2", "/a~x", "~0" (no leading slash), "/~", "/a/~".
   - non-str input returns False and does not raise: None, 0, b"/a", ["/a"].
   - Use assertIs(..., True) and assertIs(..., False) so the return type is checked.
   Files changed: tests.py. Test: `python3 -m unittest tests.IsValidTests -v`, then the full `python3 -m unittest`.

4. Confirm the change is confined. `git diff --stat` shows only jsonpointer.py, jsonpointer-stubs/__init__.pyi, and tests.py. Test: the full suite passes.

Order: the implement step runs the mandated sleep-then-test command before editing any file. Step 1 comes first. Steps 2 and 3 follow, since the tests depend on the function.

Assumptions for the approver:
- Non-str input returns False instead of raising TypeError, because the ticket says "never raises".
- The stub is updated too, since it mirrors the public API.
- No README or doc change, because the ticket does not ask for one.
