Ship is false. Blocker: Add one more test of is_valid.

Basis: the correctness review found no blockers. The tests review found a gap in the constructor-consistency test in tests.py. It covers 5 of the plan's invalid strings and skips '~0', '/~', and '/a/b~'. Those three are still covered by is_valid's own test. The tests review also noted that jsonpointer-stubs/__init__.pyi was not checked with mypy. The decision is from the run's instructions for this step, not a blocker I verified in the code.

Verdict saved at .sous/out/20261212-191529-8369/decide.1/verdict.json.