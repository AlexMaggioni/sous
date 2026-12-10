# Story 2, gate 5: the page's stop

Verdict: passed, at commit eef109f3 (tickets 4 and 5, with the fixes after slice 2's QA), on
2026-12-10. The first run, at ffb50a4b, failed on a stop button that the gate's old words put on a
helper's card. See "First run" below.

> 5. The page's stop. Start `sous serve --port <free port> --no-open` on the same SOUS_HOME, stop a
>    helper with the stop button on its own page, and show with screenshots and the records that
>    its starter got the same message as from the terminal. Take a screenshot of a helper card that
>    shows "Asked lead:" with its question, from gate 1 or 2. On the helper's page, show in a
>    screenshot that a helper on Codex reads "a plain Codex session" (or names its agent file) and
>    that its brief is headed with its starter, not with "You". Stop the server by its pid.

The gate's words come from the rerun's brief. The first brief said "with its card's stop button".
That wording was the overseer's. The design says "The page's stop button calls the same function"
(docs/features/dynamic-workflows/DESIGN.md, 5.8), and its section 6 puts no stop button on a
helper's card.

Rerun it from the repository root, after `pnpm install`, `pnpm build` and, once,
`pnpm --filter @sous-run/cli exec playwright install chromium`:

```sh
bash docs/proof/dynamic-workflows/story-2-5.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins, in a temporary scratch git project with its own `SOUS_HOME` (`world.sh`). Gates 1 and
2 end before a page could open on them, so this script makes the same state in one run. A lead on
Sonnet at low effort, started with `--team lead` so its member is named lead, with the person in
the run, starts two helpers:

- one on Claude Code (Haiku, low), which must ask its starter which tree to write to tree.txt;
- one on Codex (gpt-6-luna, low), which writes 20 lines with `sleep 4` before each.

The lead named them tree-writer and slow-writer. The script waits on the records until the lead
has asked the person, tree-writer waits and slow-writer runs. Then it starts
`sous serve --port <free port> --no-open` on the world's `SOUS_HOME`, and `page-2.mjs` drives
Chromium with Playwright:

1. It opens tree-writer's card and takes a screenshot of "Asked lead: ...".
2. It opens slow-writer's card, which reads "Working on its task.".
3. It opens slow-writer's own page. It checks that the solo card reads "a plain Codex session"
   and that the thread heads the brief "lead to", then takes screenshots.
4. It clicks Stop on that page's run head and waits until the record says stopped.
5. It takes screenshots of the lead's page with the stop message and of the stopped card.

Then the script runs `sous tell <lead> "The tree is juniper."` and `sous wait --json` until done.
`check-2.mjs pageStop` reads the records and the lead's Claude Code session file. The script stops
the server by its pid and checks that the port no longer answers. The log is
[story-2-5/run.log](story-2-5/run.log). The trees are in
[tree-after-stop.txt](story-2-5/tree-after-stop.txt) and [tree-end.txt](story-2-5/tree-end.txt),
and the lead's thread before the person answered is in
[lead-thread-before-answer.jsonl](story-2-5/lead-thread-before-answer.jsonl). The screenshots are
listed below, and the records are under [story-2-5/records](story-2-5/records). The run took 51
seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| `sous serve --port <free port> --no-open` on the same SOUS_HOME | `sous serve --port 51220 --no-open`, pid 21468, answered `/api/home` after 2 seconds | passed |
| A helper card shows "Asked lead:" with its question | tree-writer's card at `/runs/20261210-024151-6964/20261210-024206-6968`: Now reads "Asked lead: Which tree should I write into tree.txt? I need the exact name of the tree (one line, no extra text). I will not guess; I'm waiting for your answer before writing the file." ([card-asked-lead.png](story-2-5/card-asked-lead.png)) | passed |
| The Codex helper's page reads "a plain Codex session" | slow-writer runs on Codex (`harness: codex`) and has no agent file. Its own page, `/runs/20261210-024207-36d0`, has a solo card that reads "slow-writer a plain Codex session" before and after the stop ([helper-page-before-stop.png](story-2-5/helper-page-before-stop.png), [helper-solo-card.png](story-2-5/helper-solo-card.png), [helper-page-after-stop.png](story-2-5/helper-page-after-stop.png)) | passed |
| Its brief is headed with its starter, not with "You" | the brief, #1 in slow-writer's thread, is headed "lead to slow-writer", tagged brief ([helper-brief.png](story-2-5/helper-brief.png)). The stored message stays from person, as section 16 says | passed |
| Stop the helper with the stop button on its own page | Stop on the run head of `/runs/20261210-024207-36d0`. After the click the record said stopped, ended at 07:42:22.767Z, and the page shows Resume and Discard ([helper-page-after-stop.png](story-2-5/helper-page-after-stop.png)) | passed |
| Its starter got the same message as from the terminal | the lead's thread has #4 from slow-writer to lead, "The helper slow-writer was stopped before it sent a result.", once and with no `by`. That is the text and the sender gate 4's `sous stop <helper>` wrote. The lead's entry has `delivered` equal to slow-writer's endedAt. The lead's page shows the message ([lead-page-stop-message.png](story-2-5/lead-page-stop-message.png)), and the stopped card reads "Stopped before it sent a result." ([card-stopped.png](story-2-5/card-stopped.png)) | passed |
| ... and the same note in the lead's next turn | the lead's Claude Code session has a turn at 07:42:22.859Z with that prompt and the note "The helper slow-writer, run 20261210-024207-36d0, is stopped. sous resume 20261210-024207-36d0 lets it go on. 1 of your 2 helpers still works: tree-writer. tree-writer waits for your answer. The message below is from slow-writer." | passed |
| The rest of the tree ends | the person's answer reached the lead. The lead ran `sous tell` to tree-writer with `by {"run":"20261210-024151-6964","member":"lead"}`, tree.txt holds "juniper", and the lead's run is done. slow-writer stays stopped | passed |
| Stop the server by its pid | `kill -TERM 21468`. The process ended and the port no longer answered | passed |

The stop reached a starter whose question to the person was open, as in the first run. The lead
had asked the person as #3 at 07:42:14.312Z. tree-writer was still pending, so the lead's worker
ran. The lead read the stop message at 07:42:23.659Z, 0.8 seconds after it came, and the person
answered later, as #5 at 07:42:25.024Z.

## Dynamic

No workflow file named the helpers, their number or their settings. The lead's run came from a
prompt, and the check found no workflow file in the project or the home before or after the run.
The lead started both helpers with its start tool in turn 1, with names, settings and whys it
chose ("Claude helper that must ask which tree to write.", "Codex helper doing slow sequential
writes."). Each helper's record matches its call. The lead's question to the person and its
`sous tell` to tree-writer came from its own turns.

## Could the script fail

- The first run failed: `page-2.mjs` exited 1 on a case it could not meet.
- `check-2.mjs pageStop` run by hand on this run's records, with the two helpers swapped, failed
  8 checks and exited 1 ([could-fail.txt](story-2-5/could-fail.txt), which names the command).
  The same check with the helpers in their places passed in the script. A rerun of the script
  clears the folder, and could-fail.txt with it.
- The two new page cases were not run on the build of ffb50a4b, but they would fail there. The
  first run's `story-2-5/helper-page-before-stop.png` at d84faf4d shows a Codex helper's page
  reading "a plain Claude Code session", with its brief headed "You to". `page-2.mjs` compares the
  page's text exactly, against "a plain Codex session" and "lead to".

## First run

The first run was at ffb50a4b, on 2026-12-10, and d84faf4d holds its record: this file, the script,
its log, screenshots and records under `docs/proof/dynamic-workflows/story-2-5/`. It failed on the
first brief's words "with its card's stop button". A helper's card had no stop button, so the
script stopped the helper from its own page. Everything else passed. Its screenshots also showed
the two faults that eef109f3 fixed: the Codex helper's page read "a plain Claude Code session",
and its brief was headed "You to". This rerun replaces that run's files in `story-2-5/`. Each
rerun of the script clears the folder, so the record cites the first run by its commit.

## Notes

- `page-2.mjs` no longer looks for a stop button on a helper's card.
- The screenshots show the world's temporary folder and no path in the real home. `redact` in
  `world.sh` cuts such paths from the log and the records. None was in this run's files.
- Models: the lead on Sonnet at low effort (claude-sonnet-5-5, 10 answers), tree-writer on Haiku
  at low effort (claude-haiku-5-5, 7 answers), slow-writer on gpt-6-luna at low effort (1 turn).
