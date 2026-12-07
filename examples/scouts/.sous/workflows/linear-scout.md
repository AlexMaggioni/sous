---
name: linear-scout
description: Claim each Todo issue of a Linear team and start a run for it, each hour
inputs:
  linear_team: { type: string, required: true, description: "The Linear team's key, such as ENG" }
  workflow: { type: string, default: factory, description: The workflow each issue runs }
place: folder
sous: [run, status]
on:
  schedule: "0 * * * *"
  inputs: { linear_team: ENG }
  hands_off: true
team:
  scout:
    to: [done]
---
Start a {{workflow}} run for each issue of the Linear team {{linear_team}} in the state Todo. Read
and change the issues with the tools of the Linear MCP server.

1. List the team's issues in the state Todo.
2. For each issue, one at a time:
   - Move it to In Progress, so the next scout leaves it.
   - Then start its run with `sous run {{workflow}} --ticket ENG-12`, with the issue's key in
     place of `ENG-12`. It prints the new run's id.
3. Hand off to done with one line per issue: its key and the id of its run. When no issue is in
   Todo, say so.

Change nothing else in Linear, and run no other sous command.
