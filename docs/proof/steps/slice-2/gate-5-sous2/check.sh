#!/usr/bin/env bash
# Fails at its first run, passes after. Prints git status while the agent's file is in its output folder.
echo "output folder: $SOUS_OUT"
ls "$SOUS_OUT"
echo "git status --porcelain:"
git status --porcelain
echo "git status --porcelain --ignored:"
git status --porcelain --ignored
n=$(cat "/private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa2-gate-5-sous2.Gq0tnT/check-count" 2>/dev/null || echo 0)
echo $((n + 1)) >"/private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa2-gate-5-sous2.Gq0tnT/check-count"
if [ "$n" -eq 0 ]; then echo "CHECK-FAILED on purpose, the first time. Call handoff again."; exit 1; fi
echo "check passed"
