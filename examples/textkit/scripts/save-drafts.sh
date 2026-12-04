#!/usr/bin/env bash
# The action on the route to done: saves the approved drafts, the message on stdin, to drafts.md in
# the folder the run works in. It refuses an empty message. It sends no email.
set -euo pipefail

drafts=$(cat)
if [ -z "${drafts//[[:space:]]/}" ]; then
  echo "The message has no drafts, so nothing was saved. Hand the approved drafts to done."
  exit 1
fi
printf '%s\n' "$drafts" > drafts.md
echo "Saved the drafts to $PWD/drafts.md. Nothing was sent."
