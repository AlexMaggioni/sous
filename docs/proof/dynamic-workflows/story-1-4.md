# Story 1, gate 4: a lead writes a team in a temp folder, checks it and starts it

Verdict: passed, at commit f05271a0, on 2026-12-08.

> 4. Team on the fly: the lead writes a workflow file in a temp folder outside .sous/workflows,
>    runs `sous check <path>` (exit 0), then calls `start` with the path. The helper's record holds
>    the team, and a later `sous resume` of the tree brings it back after the temp file is deleted.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-1-4.sh
```

The script makes a world (`world.sh`) whose project commits `wait.sh`, which sleeps, as a long job
does. It starts a lead on Sonnet at low effort without `--wait`. The prompt asks for a team (a
writer that runs `./wait.sh 60`, writes notes.txt and hands to a checker, which counts the lines)
written as a workflow file in a folder made by `mktemp -d`, each member on haiku at low, checked
with `sous check` until it is fine, then started with the file's path and a why. When the writer's
transcript shows `wait.sh`, the script copies the file to
[team-on-the-fly.md](story-1-4/team-on-the-fly.md), runs `check.mjs fly ... before`, runs
`sous stop` of the lead, deletes the file, runs `sous resume` of the lead and `sous wait`, and then
`check.mjs fly ... after`. A done run cannot be resumed ("Run X is done, so there is nothing to
resume."), so the script stops the tree mid-work. The log is [story-1-4/run.log](story-1-4/run.log)
and the records are under [story-1-4/records](story-1-4/records). It took 107 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The file is in a temp folder outside the workflow folders | the lead's `start` name is `/var/folders/.../T/tmp.mZYM37pNJG/cache.md`, outside `.sous/workflows` and the home's `workflows` | passed |
| `sous check <path>` exits 0 before the start | the lead ran `sous check` twice in its shell. The first said "has 3 problems" with "Exit code 1" (`harness` of writer and checker "must be claude or codex"). The lead fixed the file, and the second said "... cache.md is fine." with no exit code. Both came before the `start` call | passed |
| `start` with the path | the reply names helper `cache`, run 20261208-164658-a989, whose record's `workflow.file` is the path, with `parent.why` the call's why | passed |
| The helper's record holds the team | `team.members`: writer and checker, each claude, haiku, low | passed |
| `sous resume` brings it back after the file is gone | `sous stop` said "Its helper cache, run ..., is stopped." The file was deleted, `sous resume` said the helper goes on, and the writer and checker wrote 14 transcript lines after the resume. The helper and the lead are done, and the file is still gone | passed |
| Each member ran as recorded | the writer's session file: 5 answers from claude-haiku-5-5; the lead's from claude-sonnet-5-5; no advisor call | passed |

## Dynamic

The lead's run came from a prompt. The team, its two members, their routes and their settings
exist first in the file the lead wrote in its own turn. That file is gone at the end, and the
helper's record still holds the team.

## Could the script fail

`check.mjs fly` given another file than the lead's failed: "the lead started the file
/tmp/other/team.md". The after phase given a resume time later than the run failed: "the helper's
members worked after the resume: , 0 transcript lines".

## Notes

- After the first passing run, the check got stricter. It logs each `sous check` result on one
  line, asks for one result that says "is fine." with no "Exit code", and checks that the members
  wrote transcript lines after the resume. This run has those checks.
- No path in the real home appears in the log or the records.
- Models: the lead on Sonnet at low; the writer and the checker on haiku at low.
