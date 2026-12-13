Ship is false. Blocker: Add one more test of is_valid.

Both review findings said "No blockers", but this run's decide step sends the work back to implement whatever the findings say. The verdict is saved at .sous/out/20261212-191529-8369/decide.3/verdict.json with ship false.

Minor gaps the tests review noted, which the added test could cover: no test that 'a/b' (a slash with no leading slash) is False, and no str-subclass test (not required by the plan). The step 3 stub is unchecked because mypy was not run.