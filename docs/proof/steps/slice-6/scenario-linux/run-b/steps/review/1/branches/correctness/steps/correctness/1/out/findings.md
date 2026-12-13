# Correctness review of 2e6d2e4

No blockers.

Checked: regex `(?:/(?:[^~]|~[01])*)?` with fullmatch matches exactly the spec (empty string, or "/" followed by tokens where each "~" is "~0" or "~1"). Trailing newline is not dropped by fullmatch. Non-str input returns False before the regex, so it never raises. `re` is imported. Spot checks of edge cases (empty, "/", "/a\n", "/~01", "/~2", "~", "a", "\n/a") agree with the spec. Stub and tests match the implementation.
