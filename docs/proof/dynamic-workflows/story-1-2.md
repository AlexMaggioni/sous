# Story 1, gate 2: a lead starts a council of three helpers on two harnesses

Verdict: passed, at commit f05271a0, on 2026-12-08.

> 2. Council: a lead starts three helpers with `start`, each with `set` and `why`, on 2 harnesses
>    with different models and efforts. The records hold the team members' harness, model and
>    effort, and `parent.why`. The session files or turn records show each helper ran on the
>    program and model it was set to.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-1-2.sh
```

The script makes a world as gate 1 does (`world.sh`) and runs one lead on Sonnet at low effort
with `sous run --wait --json --hands-off`. The prompt asks for a council on a cache design question:
three helpers at the same time, on Claude Code and Codex, with different models and efforts, as
plain sessions, each with a `set` and a `why`, from haiku at low, sonnet at medium, or gpt-6-luna at
low. `check.mjs council` then reads the lead's transcript, every run record of the tree, and the
Claude Code session files and Codex rollouts. The log is [story-1-2/run.log](story-1-2/run.log)
and the records are under [story-1-2/records](story-1-2/records). It took 34 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Three `start` calls, each with `set` and `why` | the lead's transcript, turn 1: `helper-haiku` with `["model=haiku","effort=low","harness=claude"]`, `helper-sonnet` with `["model=sonnet","effort=medium","harness=claude"]`, `helper-codex` with `["model=gpt-6-luna","effort=low","harness=codex"]`, each with a why. Each reply names its run, and the lead's record has those three helpers | passed |
| Two harnesses, different models and efforts | claude, claude, codex; haiku, sonnet, gpt-6-luna; low, medium, low | passed |
| The records hold each member's settings | each helper's `team.members` and `agents` hold the harness, model and effort its call set | passed |
| `parent.why` | each helper's `parent` is `agent` of the lead's run, with the call's why word for word, and the helper was made after the call | passed |
| Each helper ran on what it was set to | Claude Code session files: helper-haiku answered from claude-haiku-5-5, helper-sonnet from claude-sonnet-5-5, with no advisor call. The Codex rollout of helper-codex ran on gpt-6-luna at low | passed |
| The council answered | each helper is done, the lead's thread has a message from each, and the lead is done with its pick | passed |

## Dynamic

The lead's run came from a prompt, and the project and the home hold no workflow file. The three
helpers, their number, their names and their settings appear first in the lead's own `start` calls
in its turn 1, and each helper's record matches its call.

## Could the script fail

`check.mjs council` on the records of gate 3's lead failed: "three helpers started: poet", "two
harnesses: codex", "different efforts: low". On gate 5's lead it failed "different efforts: low,
low, low".

## Notes

- No path in the real home appears in the log or the records. The records' paths are temporary
  folders.
- Models: the lead on Sonnet at low; helpers on haiku at low, sonnet at medium, gpt-6-luna at low.
- In one of the gate 6 runs of the same prompt, the lead first called `start` twice with
  `harness=claude-code` and got "set harness=claude-code: there is no harness claude-code. The
  harnesses are claude and codex." It retried with `claude`. See "Outside the gates" in the reply.
