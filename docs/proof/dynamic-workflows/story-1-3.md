# Story 1, gate 3: sous refuses a wrong model and the lead picks again

Verdict: passed, at commit f05271a0, on 2026-12-08.

> 3. Wrong model: the lead gets the refusal with the list and starts the helper again on a listed
>    model. The lead's turn record has the refusal and the retry, and no failed helper is left in
>    the tree.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-1-3.sh
```

The script makes a world (`world.sh`), runs `sous catalog --json` to see that Codex is ready and
does not list `gpt-5`, then runs a lead on Sonnet at low effort. The prompt asks for a Codex helper
named `poet` with `set` exactly `["harness=codex","model=gpt-5","effort=low"]`, without reading the
catalog first, and on a refusal to start it again on gpt-6-luna at low. `check.mjs wrong` builds
the refusal it expects from the catalog's own list of Codex models and compares it word for word.
The log is [story-1-3/run.log](story-1-3/run.log) and the records are under
[story-1-3/records](story-1-3/records). It took 26 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The refusal names the list | the lead's transcript, turn 1: the call with `model=gpt-5` got the error `set model=gpt-5: Codex has no model gpt-5. It lists: gpt-6-luna, gpt-5.6-luna.`, the list the catalog gives | passed |
| The lead starts it again on a listed model | then one `start` that worked, with `["harness=codex","model=gpt-6-luna","effort=low"]` and the name `poet` | passed |
| The turn record has both | both calls and both results are in `transcripts/agent.jsonl` of run 20261208-164644-a067 | passed |
| No failed helper is left | the lead's record has one helper, and the sous home holds two runs: the lead and that helper. The helper has the name the retry asked for, so the refused call took no name or number | passed |
| The helper ran on Codex as set | its record says codex, gpt-6-luna, low; its rollout ran on gpt-6-luna at low; it is done | passed |

## Dynamic

The lead's run came from a prompt, and no workflow file named `poet`. Both `start` calls, the
refused one and the retry, are the lead's own, and the helper's record matches the retry.

## Could the script fail

`check.mjs wrong` with `gpt-4` as the refused model, on the same records, failed: "the lead called
start with model=gpt-4 0 times", and the retry and count checks failed after it.

## Notes

- The name check ("the helper has the name the retry asked for") came after the first passing run,
  and this run has it.
- No path in the real home appears in the log or the records.
- Models: the lead on Sonnet at low; the helper on gpt-6-luna at low. The refused call started
  nothing.
