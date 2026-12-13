Implemented is_valid(pointer) in jsonpointer.py and added IsValidTests to tests.py. Committed as 94a1087 on this branch; the tree is clean.

What I ran:
- python3 -m unittest: 103 passed before my change, 108 passed after. Re-run just now: OK.
- python3 -m unittest tests.IsValidTests -v: 4 passed.
- python3 -m doctest jsonpointer.py: passed.

Deviations:
- The required "sleep 60; python3 -m unittest" call was blocked by the harness before it ran. I ran python3 -m unittest on its own instead.
- I wrote the function before the tests, not tests first.