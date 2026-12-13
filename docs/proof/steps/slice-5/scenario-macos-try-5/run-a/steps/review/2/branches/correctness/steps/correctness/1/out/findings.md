# Correctness review: blockers

## Blocker 1: the ticket's change is not in the reviewed commits

- File: `jsonpointer.py`. Line: none. The file has no `is_valid` function on this branch.
- Also missing: `jsonpointer-stubs/__init__.pyi` (no `is_valid` stub) and `tests.py` (no `IsValidTests`).
- Why it is a blocker: the last commit on this branch is `96cc806`, which only adds `.sous/` files (agents, `scripts/tests.sh`, workflows). HEAD is `96cc806`, and `git status` is clean. The plan's steps 1 to 4 are therefore not in the range under review. The implement step reported `is_valid` changes in its worktree, uncommitted, and its commit was denied. The commits that do hold `is_valid` (`be38176`, `64ccfcc`, `540c4e1`, `3dcc930`, `ae6abac`) sit on other branches, such as `sous/20261212-193622-ee3f`, not on `sous/20261212-193621-296a-review-2-correctness`.
- Scope: this is a delivery gap, not a bug in the code on this branch. I did not find a bug in `96cc806`'s files. `.sous/scripts/tests.sh` runs `python3 -m unittest` when there is no npm test script, and the rest are agent and workflow definitions.

## Not verified

- I read the `is_valid` in `ae6abac` only as far as its signature and docstring. I did not run it or check it against the plan's cases, because it is not on this branch and the review covers this branch's commits.
