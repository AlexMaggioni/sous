No blockers.

Checked commit 03b8811 against plan.md steps 1, 2, 3 and 5. The regex r'|/(?:[^~]|~[01])*' with fullmatch matches the RFC 6901 syntax, and the non-str guard means it never raises. A 200,000-case random fuzz found no disagreement between is_valid and JsonPointer construction. python3 -munittest passes (108 tests). Step 4 (test_decide_asked_for_this) is not in the commit, which is expected unless decide asks for it.
