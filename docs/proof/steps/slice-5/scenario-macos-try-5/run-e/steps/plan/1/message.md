The plan is saved at .sous/out/20261212-193624-fa9a/plan.1/plan.md. It has five steps:
1. Add module-level is_valid(pointer) to jsonpointer.py. It returns False for non-str input and True for "". Otherwise it requires a leading "/" and checks that every "~" is followed by "0" or "1", using a regex. It is wrapped in try/except so it never raises.
2. Add IsValidTests to tests.py with true, false, and non-str cases. Import is_valid. Existing tests stay unchanged.
3. If jsonpointer-stubs/__init__.pyi declares module functions, add is_valid there too.
4. Run python tests.py, including doctests. The new tests must fail before the implementation and pass after.
5. No commit unless asked.
Choices to confirm: non-str input returns False rather than raising, and array index syntax is not validated, because the ticket defines validity only by the "/" and "~" rules.