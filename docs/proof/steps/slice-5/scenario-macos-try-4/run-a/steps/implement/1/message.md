Implemented is_valid(pointer) in jsonpointer.py and committed as 0e11415 on this branch.

Behavior: returns False for non-str input, True for '', False for strings not starting with '/', and otherwise uses JsonPointer._RE_INVALID_ESCAPE to reject any '~' not followed by 0 or 1 (including a trailing '~'). It has no try/except and cannot raise on any input. It has a docstring with doctests.

Tests (tests.py): added IsValidTests (5 methods covering the empty string, valid pointers, missing leading slash, bad escapes, and non-string input) and imported is_valid. I ran them first and saw them fail on the missing import, then they passed.

Ran: python3 -m unittest tests.IsValidTests (5 OK); python3 -m unittest (109 OK); python3 -m doctest jsonpointer.py (OK); sh .sous/scripts/tests.sh (exit 0).

I did not add test_decide_asked_for_this because decide has not asked for it yet.