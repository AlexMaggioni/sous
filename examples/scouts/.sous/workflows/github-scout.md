---
name: github-scout
description: Claim each open GitHub issue with a label and start a run for it, each hour
inputs:
  label: { type: string, default: sous, description: The label of the issues to start }
  workflow: { type: string, default: ticket, description: The workflow each issue runs }
place: folder
sous: [run, status]
on:
  schedule: "0 * * * *"
  hands_off: true
team:
  scout:
    to: [done]
---
Start a {{workflow}} run for each open issue of this repository with the label `{{label}}`. Use
the `gh` command.

1. List the open issues with that label. Skip each issue that has the label `sous-claimed` too,
   since an earlier scout started it.

   ```sh
   gh issue list --label {{label}} --state open --json number,title,labels
   ```

2. For each other issue, one at a time, with the issue's number in place of `12`:
   - Claim it with the label `sous-claimed`, so the next scout skips it. When the repository has
     no such label yet, make it first with `gh label create sous-claimed`.

     ```sh
     gh issue edit 12 --add-label sous-claimed
     ```

   - Then start its run with the issue's title and body. It prints the new run's id.

     ```sh
     sous run {{workflow}} --ticket "$(gh issue view 12 --json title,body --jq '.title + "\n\n" + .body')"
     ```

3. Hand off to done with one line per issue: its number and the id of its run. When no issue is
   left to start, say so.

Change nothing else on GitHub, and run no other sous command.
