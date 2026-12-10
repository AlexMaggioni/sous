# Story 2, gate 5: the page's stop

Verdict: failed, at commit ffb50a4b (tickets 4 and 5), on 2026-12-10. The words "with its card's
stop button" are not met: a helper's card on the page has no stop button. Everything else in the
gate passed, with the stop made from the helper's own page.

> 5. The page's stop: start `sous serve --port <free port> --no-open` on the same SOUS_HOME, stop a
>    helper with its card's stop button, and show with screenshots and the records that its
>    starter got the same message as from the terminal. Take a screenshot of a helper card that
>    shows "Asked lead:" with its question, from gate 1 or 2. Stop the server by its pid.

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

- tree-helper on Claude Code (Haiku, low), which must ask its starter which tree to write to
  tree.txt;
- slow-helper on Codex (gpt-6-luna, low), which writes 20 lines with `sleep 4` before each.

The script waits on the records until the lead has asked the person, tree-helper waits and
slow-helper runs. Then it starts `sous serve --port <free port> --no-open` on the world's
`SOUS_HOME`, and `page-2.mjs` drives Chromium with Playwright:

1. It opens tree-helper's card and takes a screenshot of "Asked lead: ...".
2. It opens slow-helper's card and looks for a stop button in it.
3. There is none, so it opens slow-helper's own page, clicks Stop on its run head and waits until
   the record says stopped.
4. It takes screenshots of the lead's page and of the stopped card.

Then the script runs `sous tell <lead> "The tree is juniper."` and `sous wait --json` until done,
`check-2.mjs pageStop` reads the records and the lead's Claude Code session file, and the script
stops the server by its pid and checks the port no longer answers. The log is
[story-2-5/run.log](story-2-5/run.log), with the trees
[tree-after-stop.txt](story-2-5/tree-after-stop.txt) and [tree-end.txt](story-2-5/tree-end.txt),
the lead's thread before the person answered
([lead-thread-before-answer.jsonl](story-2-5/lead-thread-before-answer.jsonl)), the screenshots
below and the records under [story-2-5/records](story-2-5/records). It took 33 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| `sous serve --port <free port> --no-open` on the same SOUS_HOME | `sous serve --port 59804 --no-open`, pid 86149, answered `/api/home` after 2 seconds | passed |
| A helper card shows "Asked lead:" with its question | tree-helper's card at `/runs/20261210-013901-3714/20261210-013907-b422`: Now reads "Asked lead: Which tree name should I write into tree.txt? Reply with the name as a single line." ([card-asked-lead.png](story-2-5/card-asked-lead.png)) | passed |
| Stop a helper with its card's stop button | slow-helper's card ([card-working.png](story-2-5/card-working.png)) has three buttons: Close, "Join in paradev" and the Join menu. It has no stop button. `packages/view/src/member/helper-card.tsx` gives the card only `JoinActions` | failed |
| Stop the helper from the page | slow-helper's own page, `/runs/20261210-013908-1f67`, has Stop on its run head ([helper-page-before-stop.png](story-2-5/helper-page-before-stop.png)). The click stopped the run ([helper-page-after-stop.png](story-2-5/helper-page-after-stop.png)) | passed |
| Its starter got the same message as from the terminal | the lead's thread has #4 from slow-helper to lead, "The helper slow-helper was stopped before it sent a result.", once and with no `by`, the same text and sender gate 4's `sous stop <helper>` wrote. The lead's entry has `delivered` equal to slow-helper's endedAt (06:39:18.776Z). The lead's page shows the message ([lead-page-stop-message.png](story-2-5/lead-page-stop-message.png)), and the stopped card reads "Stopped before it sent a result." ([card-stopped.png](story-2-5/card-stopped.png)) | passed |
| ... and the same note in the lead's next turn | the lead's Claude Code session has a turn at 06:39:19.003Z with that prompt and the note "The helper slow-helper, run 20261210-013908-1f67, is stopped. sous resume 20261210-013908-1f67 lets it go on. 1 of your 2 helpers still works: tree-helper. tree-helper waits for your answer. The message below is from slow-helper." | passed |
| The rest of the tree ends | the person's answer reached the lead. The lead ran `sous tell` to tree-helper, with `by {"run":"20261210-013901-3714","member":"lead"}`, and tree.txt holds "juniper". The lead's run is done, and slow-helper stays stopped | passed |
| Stop the server by its pid | `kill -TERM 86149`; the process ended and the port no longer answered | passed |

## What would make it pass

A stop button on a running helper's card, calling the same stop as the run head
(`packages/view/src/pages/run-head.tsx:162-175`). The design does not rule it out; it says "The
page's stop button calls the same function" (docs/features/dynamic-workflows/DESIGN.md:653) and
names no place for it. The rest of this script needs no change: `page-2.mjs` clicks the card's
button when it finds one, and stops from the run head only when it does not.

## Finding: a stop reaches a starter that waits for the person while another helper is pending

This is the other half of the review's open question (gate 4 has the first). When slow-helper
was stopped, the lead's question to the person (#3, 06:39:13.050Z) was open, and tree-helper was
still pending, so the lead's worker ran. The lead's thread before the person answered:

```
{"seq":3,"from":"lead","to":"person","text":"My helper tree-helper needs to know which tree name to write into tree.txt. ...","at":"2026-12-10T06:39:13.050Z"}
{"seq":4,"from":"slow-helper","to":"lead","text":"The helper slow-helper was stopped before it sent a result.","at":"2026-12-10T06:39:18.856Z"}
{"read":4,"at":"2026-12-10T06:39:19.756Z"}
```

The lead read the stop message 0.9 seconds after it came, in a turn of its own, and the person
answered later, as #5 at 06:39:21.047Z. So a stop or an ending reaches a starter whose question
to the person is open as long as another of its helpers is pending. Once none is, its run is
waiting and nothing starts its worker, as gate 4 shows.

## Dynamic

No workflow file named the helpers, their number or their settings: the lead's run came from a
prompt, and the check found no workflow file in the project or the home before and after. The
lead started both helpers with its start tool in turn 1, with the settings and whys it chose,
and each helper's record matches its call. The lead's question to the person and its
`sous tell` to tree-helper came from its own turns.

## Could the script fail

- It failed: the card's stop button is missing, and `page-2.mjs` exited 1.
- `check-2.mjs pageStop` run on the same records with the two helpers swapped failed 8 checks and
  exited 1 ([could-fail.txt](story-2-5/could-fail.txt)).

## Notes

- The log lists the card's buttons by their inner text, `["","Join in paradev",""]`. The two
  empty ones are the Close icon button (`aria-label="Close"`) and the Join menu's arrow, as the
  screenshot shows.
- The screenshots show the world's temporary folder and no path in the real home. `redact` in
  `world.sh` cuts such paths from the log and the records; none was in this run's files.
- Models: the lead on Sonnet at low effort, tree-helper on Haiku at low effort, slow-helper on
  gpt-6-luna at low effort.
