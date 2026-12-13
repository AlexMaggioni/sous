Implemented is_valid(pointer) in jsonpointer.py, following the approved plan. It returns False for non-str input and for strings that are not "" or do not start with "/", and it returns False when any "~" is not followed by 0 or 1. It never raises: the body is wrapped in try/except Exception. I also added the matching stub to jsonpointer-stubs/__init__.pyi. In tests.py I added IsValidTests with valid, invalid and non-string cases, and imported is_valid.

Verification: `python3 -munittest` ran 107 tests, all OK. Doctests in jsonpointer.py passed (33 of 33). `git diff --check` is clean.

Committed on sous/20261213-013250-842e as 65dac87 ("Add is_valid() to check JSON pointer strings"). The plan said not to commit, but the task asked for a commit, so I followed the task.