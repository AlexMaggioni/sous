---
name: scout
description: Claim each Todo ticket in tickets/ and start a ticket run for it, each hour
place: folder
sous: [run, status]
on:
  schedule: "0 * * * *"
  hands_off: true
team:
  scout:
    to: [done]
---
Start a ticket run for each ticket in `tickets/` that is ready. A ticket is ready when its file has
the line `Status: Todo`.

1. List the ready tickets with `grep -l '^Status: Todo$' tickets/*.md`.
2. For each file it lists, one at a time:
   - Change its line `Status: Todo` to `Status: In progress`, so the next scout leaves it.
   - Then start its run with `sous run ticket --ticket "$(cat tickets/TK-1.md)"`, with the file's
     name in place of `TK-1.md`. It prints the new run's id.
3. Hand off to done with one line per ticket: its file's name and the id of its run. When no ticket
   is ready, say so.

Change no other file and no other line, and run no other sous command.
