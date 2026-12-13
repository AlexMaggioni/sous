# Story 1, gate 6: the page shows each helper's settings and why

Verdict: passed, at commit 8e3935d2, on 2026-12-09 (UTC). At commit f05271a0 it failed: the
council's helper cards showed no branch.

> 6. The page. Start `sous serve --port <free port> --no-open` on the same SOUS_HOME and take
>    screenshots of the council's helper cards and of a helper's run head: each helper's harness,
>    model, effort, why, kind, folder and branch, and "Started by lead in run <id>: <why>". A team
>    on the fly shows "made for this run" with no link. Also start a run from the Start form with
>    "This folder" and show that its record has `place: "folder"`. Stop the server by its pid.

Rerun it from the repository root, after `pnpm install`, `pnpm build` and, once,
`pnpm --filter @sous-run/cli exec playwright install chromium`:

```sh
bash docs/proof/dynamic-workflows/story-1-6.sh
```

The script makes a world (`world.sh`) and starts two leads side by side, both on Sonnet at low
effort. One holds the council of gate 2. The other makes a team on the fly, as in gate 4, and
starts it with `place` worktree. The script runs `check.mjs council` and `check.mjs fly` on them.
Then it adds a project workflow `hello.md` with one member on haiku at low and `place: worktree`.
It starts `sous serve --port <free port> --no-open` in the project on the world's `SOUS_HOME`,
using $PORT when set, and runs [page.mjs](page.mjs).

page.mjs drives Chromium with the Playwright of `packages/cli`. It reads the expected values from
the run records, checks each case on the page and saves the screenshots. The script then checks
the record of the run the form started and waits for it. Last, it stops the server by its pid and
sees the port close. The log is [story-1-6/run.log](story-1-6/run.log), and the records of the
three trees are under [story-1-6/records](story-1-6/records). It took 60 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Each council helper's harness, model and effort | the card at `/runs/<lead>/<helper>`. Settings reads "Claude Code, haiku, low effort", "Claude Code, sonnet, medium effort" and "Codex, gpt-6-luna, low effort". [council-card-helper-haiku.png](story-1-6/council-card-helper-haiku.png), [-sonnet](story-1-6/council-card-helper-sonnet.png), [-codex](story-1-6/council-card-helper-codex.png) | passed |
| Its why | Why reads each helper's `parent.why` | passed |
| Its kind | What reads "A plain session" | passed |
| Its folder | Folder reads the lead's worktree, `<sous home>/worktrees/20261208-190502-5301`, where each council helper works | passed |
| Its branch | Branch reads "sous/20261208-190502-5301, shared with agent", the lead's branch, which the helper works on in the lead's worktree. The card's rows are Why, What, Settings, Folder, Branch, Session | passed |
| A helper's run head | `/runs/<helper>` reads "Started by agent in run 20261208-190502-5301: Council member 1: fast, cheap Claude Code view.", with the run id linked to `/runs/<lead>`, and "Works in <the lead's worktree>". [council-helper-head-helper-haiku.png](story-1-6/council-helper-head-helper-haiku.png) | passed |
| A team on the fly shows "made for this run" with no link | `GET /api/runs/20261208-190514-d4d7` has `workflow.made: true`. The card's What reads "The workflow caching, made for this run", with each member's settings, its folder and "Branch sous/20261208-190514-d4d7". The head reads "Workflow caching, made for this run" with no link inside, the branch and the Started by line. [fly-card.png](story-1-6/fly-card.png), [fly-head.png](story-1-6/fly-head.png) | passed |
| Start from the form with "This folder" | `/start?workflow=hello`: "Where it works" first shows "A new worktree" picked, from hello.md's place line. A click picks "This folder" (`aria-pressed`), and the screenshot waits until that button shows the picked color. Start opens the new run's page, whose head reads "Works in" the project. [start-form.png](story-1-6/start-form.png), [start-run-head.png](story-1-6/start-run-head.png) | passed |
| Its record has `place: "folder"` | run 20261208-190553-8639's `run.json` has `place` folder, the project itself as its folder, no branch and the workflow hello. The run ran to done | passed |
| Stop the server by its pid | `kill -TERM 86592`. The process is gone, and port 53800 no longer answers | passed |

The starter's member is named `agent` here, the name sous gives the member of `sous run
"<prompt>"`, so the line reads "Started by agent in run ...". The gate's "lead" is that member.

## Dynamic

Both leads came from prompts. The council's three helpers come from the first lead's own `start`
calls. The team on the fly, with its members and settings, comes from the file the second lead
wrote and checked: its first `sous check` exited 1 with "There is no `start`", and its second said
"is fine.". The script wrote `hello.md` after both leads ended, only for the Start form.

## Could the script fail

It failed at commit f05271a0 on the branch case: the card's rows were Why, What, Settings, Folder
and Session, with no Branch.

The script also failed twice for faults of its own, and both fixes check no less:
- page.mjs read `workflow.made` from `run.json`, where sous keeps only the file. It now reads
  `made` from `GET /api/runs/<id>`, which is what the page reads.
- The first start-form.png caught the toggles while their colors faded, so "A new worktree" still
  looked picked after the click. page.mjs now waits until "This folder" shows the picked color, and
  checks that color.

For commit 8e3935d2, the branch case now asks for the exact text "sous/<lead id>, shared with
<member>", and it checks from the records that the helper works in the lead's worktree on that
branch. Before, it asked only for a Branch row.

## Notes

- The screenshots show temporary folders under `/private/var/folders`, not the real home. `world.sh`
  cuts the repository path, paths in the real home and the login name from the log and the records.
- No lead guessed a wrong harness. Every `harness=` value in the three council calls is claude or
  codex.
- The council lead's reply says it "called handoff to person by mistake while waiting", that sous
  refused it, and that this had no effect.
- Models: the leads on Sonnet at low. The council ran on haiku at low, sonnet at medium and
  gpt-6-luna at low. The team on the fly and hello's member ran on haiku at low.
