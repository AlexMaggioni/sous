# Plan: add is_valid(pointer) to jsonpointer.py

Context read:
- jsonpointer.py has public functions set_pointer, resolve_pointer, pairwise, escape, unescape and class JsonPointer. There is no is_valid yet. Its doctests run through load_tests.
- tests.py is unittest-based, with one class per area (e.g. WrongInputTests, AltTypesTests). Run with `python3 -munittest` (makefile `test`).
- jsonpointer-stubs/__init__.pyi is a type stub. It should get the new signature too.

Steps:
1. In jsonpointer.py, add `def is_valid(pointer) -> bool` near resolve_pointer, with a docstring and doctest examples (valid: "", "/", "/foo", "/a~0b", "/a~1b"; invalid: "foo", "/a~", "/a~2", "/~").
2. Implementation: return False if pointer is not a str (no raise). Return True if pointer == "". Otherwise require pointer[0] == "/" and every "~" followed by "0" or "1". Use a regex such as `re.fullmatch(r'(?:[^~]|~[01])*', pointer[1:])` or an explicit loop. Do not construct JsonPointer, because its errors would have to be caught and that is broader than the ticket asks. Nothing inside is wrapped in a try, so nothing can raise.
3. Add tests to tests.py: a new `IsValidTests(unittest.TestCase)` class covering the empty string, a bare "/", valid escapes, "~" at the end, "~" followed by 2 or x, a missing leading "/", characters such as a newline (stay valid), and non-string inputs (None, 1, b"/", []) returning False without raising.
4. Add the `is_valid` signature to jsonpointer-stubs/__init__.pyi.
5. Run `python3 -munittest` and confirm all tests pass, including the new doctests.
6. Leave the change in the working tree. Commit only when asked.

Assumptions:
- Non-str input returns False, since the ticket says it never raises.
- Any other character after the leading "/" is allowed, per the spec as given.
