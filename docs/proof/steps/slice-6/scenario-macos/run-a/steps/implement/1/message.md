is_valid(pointer) is implemented in jsonpointer.py and committed as 1d1bc6c on this branch. It returns False for non-str input, True for "", and otherwise checks with a fullmatch regex that the string starts with "/" and every "~" is followed by "0" or "1". Tests are in a new IsValidTests class in tests.py, and the import was updated.

Tests run: `python3 -m unittest` gives 107 tests, all OK. `python3 -m unittest tests.IsValidTests -v` gives 3 tests, OK. `python3 -m doctest jsonpointer.py` passes. `git diff --check` is clean.

Deviation from the plan: the plan listed "/a\n" as invalid. Under the ticket's rule a newline is an ordinary character, so "/a\n" is valid. I moved it to the valid list and kept the code to the ticket rule. Note this in the review.

test_decide_asked_for_this has not been added. Per the task, implement adds it only when decide asks for it, and decide has not run yet. If decide sends the work back, add that test then.