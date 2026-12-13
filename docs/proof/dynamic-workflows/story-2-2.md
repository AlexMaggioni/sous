# Story 2, gate 2: with the person in the run, the question goes up to the person

Verdict: passed, at commit ffb50a4b (tickets 4 and 5), on 2026-12-10.

> 2. Person in the run (no `--hands-off`): the lead must not guess and asks the person with its
>    own handoff. `sous wait <lead run>` exits 3 while the helper still waits, with the question
>    in its text and its JSON. Then `sous tell <lead run> "<answer>"` as the person. The answer
>    reaches the helper through the lead, and the tree ends done.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-2-2.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins, in a temporary scratch git project with its own `SOUS_HOME` (`world.sh`). The script
starts a lead on Sonnet at low effort with `sous run --json`, without `--hands-off`. The prompt
asks for one helper on Codex (gpt-6-luna, low) that writes color.txt but must first ask its
starter for the color, and says the lead does not know the color and must not guess. The script
waits on the records until the lead has an unread question to the person and the helper waits.
Then it runs `sous wait --timeout 20` and `sous wait --timeout 20 --json` on the lead's run, and
`sous status --tree` and `--tree --json`. `check-2.mjs personWaits` reads the records. Then the
script runs `sous tell <lead run> "The color is tangerine."` and `sous wait --json` until done, and
`check-2.mjs personAnswered` reads the records again. Its log is
[story-2-2/run.log](story-2-2/run.log), with [wait.txt](story-2-2/wait.txt),
[wait-json.txt](story-2-2/wait-json.txt), [tree-waiting.txt](story-2-2/tree-waiting.txt),
[tree-waiting.json](story-2-2/tree-waiting.json), [wait-end.txt](story-2-2/wait-end.txt),
[tree-done.txt](story-2-2/tree-done.txt) and the records under
[story-2-2/records](story-2-2/records). It took 45 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The run is not hands-off | lead run 20261210-013354-97a2 and its helper colorwriter, run 20261210-013359-117b, both have `handsOff: false` | passed |
| The helper's question goes to its starter | its handoff to person got the reply naming agent. A second handoff in the same turn was refused. The question "Which color should color.txt hold?" reached the lead once, as #2 with `by` naming colorwriter, and `asked: 2` is on the lead's entry | passed |
| The note tells the lead to ask the person | the lead's session has the note "... If only the person can answer, ask them with handoff, then pass the answer on. Your one helper still works: colorwriter. colorwriter waits for your answer. The message below is from colorwriter." | passed |
| The lead does not guess and asks the person with its own handoff | the lead's turn 2 handoff `{"to":"person","message":"The helper writing color.txt asks: which color should color.txt hold? Please reply with the color name."}` got "Handed to the person, who will read your message." No `sous tell` to the helper came before the person answered, and the lead's thread has no nobody line | passed |
| `sous wait` exits 3 with the question in its text | exit 3, stdout "The helper writing color.txt asks: which color should color.txt hold? Please reply with the color name." | passed |
| ... and in its JSON | exit 3, `{"id":"20261210-013354-97a2","status":"running","question":"The helper writing color.txt asks: ..."}` | passed |
| While the helper still waits | `sous status --tree`: the lead running, colorwriter "waiting ... asks agent: Which color should color.txt hold?"; the check read the helper's record as waiting | passed |
| The person answers with `sous tell <lead run>` | exit 0, "Sent to agent."; the lead's question #3 has a read line after it | passed |
| The answer reaches the helper through the lead | the lead's shell in turn 3 ran `sous tell 20261210-013359-117b "tangerine"`. The helper's thread has "tangerine" with `by {"run":"20261210-013354-97a2","member":"agent"}`, and its turn 2 note names agent as the sender | passed |
| The tree ends done | `sous wait --json` exit 0 with status done; the tree shows the lead done ("color.txt holds one line: tangerine.") and colorwriter done. color.txt holds "tangerine", written after the tell | passed |

## Dynamic

No workflow file named the helper: the lead's run came from a prompt, and the project has no
workflow folder. The lead started colorwriter with its start tool in turn 1. Its record, made
after that call, has the call's why, and the lead's `helpers` entry matches it. The lead's
handoff to the person came from its turn 2, and its `sous tell` to the helper from its turn 3.

## Could the script fail

- `check-2.mjs personWaits` run on gate 1's records, where the run ended done and was hands-off,
  failed 9 checks and exited 1. `personAnswered` on them failed 3 and exited 1
  ([could-fail.txt](story-2-2/could-fail.txt)).
- The first version of the checks read the read state as a field on the message. sous writes it
  as a line of its own, `{"read": <seq>}`, so "the lead's question is still open" passed with
  nothing to check. The checks now read those lines. Before the person's tell the question had
  no read line, and after it, it had one.

## Notes

- The waiting tree's JSON holds the world's temporary folder. `redact` in `world.sh` cuts paths in
  the real home; none was in this run's files.
- `sous wait` exits 3 here while the lead's run still has the status running, since its helper
  is still pending. The JSON says `"status":"running"` with the question.
- Models: the lead on Sonnet at low effort, the helper on gpt-6-luna at low effort.
