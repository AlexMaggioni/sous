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

1. List the ready tickets:

   ```sh
   grep -l '^Status: Todo$' tickets/*.md
   ```

2. For each file it lists, one at a time, run this one command, with the file's name in place of
   `TK-1.md`. It first claims the ticket: it changes the line `Status: Todo` to
   `Status: In progress`, so the next scout leaves it. Then it starts the ticket's run with the
   claimed text, and prints the new run's id.

   ```sh
   f=tickets/TK-1.md && sed -i.bak 's/^Status: Todo$/Status: In progress/' "$f" && rm "$f.bak" && sous run ticket --ticket "$(cat "$f")"
   ```

3. Hand off to done with one line per ticket: its file's name and the id of its run. When no ticket
   is ready, say so.

Change no other file and no other line, and run no other sous command.
