# Story 2, gate 1: a hands-off lead answers its helper's question

Verdict: passed, at commit ffb50a4b (tickets 4 and 5), on 2026-12-10.

> 1. Hands-off lead: `sous run --hands-off`, and the helper asks its starter for a choice only the
>    lead knows. The records show `asked` on the lead's helper entry and the question reaching the
>    lead once. The lead's turn prompt has the question note, with `sous tell <id> "<answer>"` and
>    the hands-off sentence. The lead answered with `sous tell`, so the helper's message has `by`,
>    and the helper used the answer. The helper and the lead run on different harnesses.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-2-1.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins. `world.sh` makes a temporary scratch git project with one commit and a `SOUS_HOME` of
its own, so nothing reaches `~/.sous`, and removes both at the end. The script runs
`sous run --wait --json --timeout 600 --hands-off` with a lead on Sonnet at low effort. The prompt
asks the lead to start one helper on Codex (gpt-6-luna, low) that writes greeting.txt but must
first ask its starter for the word, and tells the lead the word is marmalade. The helper's prompt
is the lead's own, and the check proves it does not hold the word. `check-2.mjs handsOff` reads
the records, the lead's Claude Code session file and the helper's Codex rollout. Its log is
[story-2-1/run.log](story-2-1/run.log), the tree is [tree.txt](story-2-1/tree.txt), and the
records are under [story-2-1/records](story-2-1/records). It took 31 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The lead's run is hands-off | lead run 20261210-013231-8c9d: `handsOff: true` in its record, and its helper greeter, run 20261210-013236-3658, keeps it | passed |
| The helper and the lead run on different harnesses | the lead on claude (Sonnet, low), the helper on codex (gpt-6-luna, low); Codex's rollout shows its 2 turns on gpt-6-luna at low | passed |
| The helper asks its starter | the helper's handoff to person got "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt." Its thread has one question, "Which greeting word should I put in greeting.txt?" | passed |
| `asked` on the lead's helper entry | the lead's record has `asked: 2`, the seq of the helper's question | passed |
| The question reached the lead once | the lead's thread has it once, as #2 from greeter with `by {"run":"20261210-013236-3658","member":"greeter"}`, and one nobody line for it | passed |
| The question note, with `sous tell` and the hands-off sentence | the lead's Claude Code session has a turn with the note "The helper greeter, run 20261210-013236-3658, asks the question below and waits for your answer. Answer with: sous tell 20261210-013236-3658 "<answer>". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer. Your one helper still works: greeter. greeter waits for your answer. The message below is from greeter." and the question as its prompt | passed |
| The lead answered with `sous tell`, so the message has `by` | the lead's shell in turn 2 ran `sous tell 20261210-013236-3658 "marmalade"`, which printed "Sent to greeter." The helper's thread has the message "marmalade" with `by {"run":"20261210-013231-8c9d","member":"agent"}` | passed |
| The helper used the answer | the helper's turn 2 has the note "The message below is from agent, which started this run." and the tell. greeting.txt holds "marmalade", written in turn 2, after the tell. The helper is done with "Wrote greeting.txt with the single line: marmalade." | passed |
| The lead wrote what it assumed | the lead's result ends with notes: "greeter asked for the greeting word; answered: marmalade (as instructed)." | passed |

## Dynamic

No workflow file in the project or the home named the helper, its number or its settings: the
lead's run came from a prompt, and the scratch project has no workflow folder. The lead started
the helper with its start tool in its turn 1. The helper's record (made after that call, with
`parent.why` equal to the call's why) and the lead's `helpers` entry match the call. The lead's
`sous tell` came from its turn 2, in its own shell.

## Could the script fail

- `check-2.mjs handsOff` run on gate 2's records, whose lead is not hands-off, failed 6 checks and
  exited 1. It failed on hands-off, the nobody line, the hands-off note and the notes in the
  result ([could-fail.txt](story-2-1/could-fail.txt)).
- The first run of the script failed on a check that was wrong. The Codex helper called handoff
  twice in its first turn, and sous refused the second with "You handed off already in this
  turn, and a turn hands off once." The check required every handoff to get the reply. It now
  requires the first handoff of each turn to get it and a second one to be refused, which is
  what the design says. The run in this record handed off once.

## Notes

- The log and the records pass through `redact` in `world.sh`, which cuts paths in the real home.
  No line was cut in this run's records. The temporary world paths stay.
- Models: the lead on Sonnet at low effort, the helper on gpt-6-luna at low effort.
