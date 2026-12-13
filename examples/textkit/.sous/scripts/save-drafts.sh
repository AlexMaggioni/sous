#!/usr/bin/env bash
# The last step of the emails workflow: saves the approved drafts, the file write/drafts.md that
# SOUS_FILES names, to drafts.md in the folder the run works in. It refuses when the file is
# missing or empty. It sends no email.
set -euo pipefail

file=$(printf '%s\n' "${SOUS_FILES:-}" | awk -F '\t' '$1 == "write/drafts.md" { print $2; exit }')
if [ -z "$file" ] || [ ! -s "$file" ]; then
  echo "The write step saved no drafts, so nothing was saved."
  exit 1
fi
cp "$file" drafts.md
echo "Saved the drafts to $PWD/drafts.md. Nothing was sent."
