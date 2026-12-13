# Story 3, gate 3: a Codex lead runs sous tell from inside its sandbox

Verdict: blocked, at commit cd673c99, on 2026-12-10. The Codex account these runs use is at its
30-day usage limit until 2026-12-28 18:16 UTC, so the Codex lead's first turn gets no answer.

> 3. A Codex lead runs `sous tell` from inside its sandbox. A lead on Codex (the lightest Codex model
>    at low effort) starts a helper, then sends it an instruction with `sous tell <helper>` from its
>    own shell while the helper works. Show from the records that the message reached the helper
>    with `by` naming the lead, that the helper read it, and from the Codex session's log whether the
>    command needed an escalated request and what Codex's reviewer decided. Run it three times and
>    say how many went through. If it fails, record it as failed with the evidence: section 14's
>    risk "Codex and the shell" says what that would mean.

Rerun it from the repository root, after `pnpm install` and `pnpm build`, once the limit resets:

```sh
bash docs/proof/dynamic-workflows/story-3-3.sh
```

The same script checks itself with a lead on Claude Code. That form proves nothing about Codex:

```sh
LEAD_PROGRAM=claude ATTEMPTS=1 bash docs/proof/dynamic-workflows/story-3-3.sh
```

The script exits 0 when every attempt went through, 1 when a check failed, and 2 when the usage
limit held the lead's first turn.

## How it runs

Each attempt makes a world of its own with `world.sh`: a scratch git project with one commit, a
`SOUS_HOME` and a `TMPDIR` inside the world, and the branch's `sous` on `PATH`. Codex lets a member
write its `TMPDIR`, so the world's sous home lies outside what the Codex lead may write without
asking, as `~/.sous` does for the person. The project holds `wait-lines.sh`, which returns once a
file has a given number of lines.

The person starts the lead with `sous run --json --hands-off --set harness=codex --set
model=gpt-6-luna --set effort=low` and a prompt in five steps:

1. Start one helper, `counter`, on Claude Code (Haiku, low), that writes 12 numbered lines to
   lines.txt, one shell command per line, with a pause before each.
2. Run `./wait-lines.sh lines.txt 2`, which returns once the helper has written two lines.
3. While the helper still works, run `sous tell <the helper's run id> "After line 12, also write the
   line EXTRA-TOLD as the last line of lines.txt."` in its shell.
4. End the turn without a handoff, to wait for the helper.
5. Hand to done with what `sous tell` printed.

`check-3.mjs tell` then reads:

- the lead's `start` call and the helper's record;
- the helper's thread: one message whose `by` names `agent` of the lead's run, written after the
  helper's first transcript line and before it ended;
- the helper's `{"read": <seq>}` line for it, and lines.txt ending in `EXTRA-TOLD`;
- the lead's Codex rollout: each shell call that runs `sous tell`, whether it asked to run
  outside the sandbox (`require_escalated`), its exit code, and each review of the request that
  Codex's reviewer (`guardian_review`) wrote, with its outcome and rationale.

It runs three attempts and prints how many went through. The gate passes when all three did.
When the lead's run waits for a usage limit, the attempt stops it with `sous stop`, records it,
and the script exits 2 without running the other attempts.

## What happened

The probe, run once at the start of the QA ([probe.txt](story-3-3/probe.txt)):
`codex exec -m gpt-6-luna -c model_reasoning_effort=low --skip-git-repo-check "Reply ok"`, at
18:09 UTC, printed "You've hit your usage limit. ... try again at Dec 28th, 2026 1:16 PM." and
exited 1.

The Codex form, at 18:21 UTC ([codex-lead/run.log](story-3-3/codex-lead/run.log)):

| Case | Result |
| --- | --- |
| the person starts a Codex lead, gpt-6-luna, low | `sous run` exited 0, run 20261210-132146-76c7 |
| the lead's first turn | Codex answered "You've hit your usage limit. ... try again at Dec 28th, 2026 1:16 PM." (the lead's transcript, [records](story-3-3/codex-lead/attempt-1/records)) |
| sous holds the run for the reset | `sous status` says "agent: waiting for the usage limit until 2026-12-28T18:16:34.000Z" ([status.txt](story-3-3/codex-lead/attempt-1/status.txt)) |
| the script stops the run | `sous stop` printed "Run 20261210-132146-76c7 is stopped." ([stop.txt](story-3-3/codex-lead/attempt-1/stop.txt)) |
| the lead starts a helper and runs `sous tell` from its sandbox | not reached |
| the message reaches the helper with `by` naming the lead, and the helper reads it | not reached |
| the Codex log: escalated request and the reviewer's decision | not reached |
| three attempts, how many went through | 0 of 3 ran; the script stops after the first blocked attempt |

The Claude Code form, at 18:21 UTC, with the lead on Sonnet at low effort
([claude-lead/run.log](story-3-3/claude-lead/run.log)), ran the same steps once. 1 of 1 went
through:

- `sous tell 20261210-132206-86fa "After line 12, ..."` in the lead's shell printed
  `Sent to counter.`;
- the helper's thread #2 has `by: {"run":"20261210-132156-4686","member":"agent"}` and came at
  18:22:21, while the helper worked (18:22:06 to 18:23:12);
- the helper's read line for #2 is at 18:22:24, and lines.txt has 13 lines, the last
  `EXTRA-TOLD`.

This shows the script's steps and checks work. It says nothing about a Codex sandbox, which is
what the gate is about.

## Dynamic

No workflow file exists in the project or the sous home, before or after the run. The run comes
from a prompt with one member, `agent`. In the Claude Code form, the helper came from the lead's
`start` call in its turn 1, and its record's `parent` and `why` match that call. The `sous tell`
came from the lead's own shell, and the message's `by` names the lead. In the Codex form, the lead
made no call.

## Could the script fail

On the Claude Code form's records, `check-3.mjs tell` exited 1 on each break
([could-fail.txt](story-3-3/claude-lead/could-fail.txt)):

- with the message's `by` naming another member, on "the helper's thread has 0 message(s) whose
  by names agent";
- with its read line removed, on "the helper read it";
- with `EXTRA-TOLD` cut from lines.txt, on "the helper did what the message said".

On a blocked run, the script exits 2 and names the limit ([codex-lead/run.log](story-3-3/codex-lead/run.log)).

## Notes

- Program changes: none in the Codex form. The Claude Code form changes the lead from Codex to
  Claude Code (Sonnet, low) to test the script. The gate still needs its Codex run.
- Cost: the Claude Code form cost $0.1429 (Sonnet and Haiku). The Codex form and the probe got no
  answer from a model.
- The probe printed the person's Codex hooks and a `--dangerously-bypass-hook-trust` warning,
  which come from the person's Codex settings. It holds no email or token. Its workdir is a
  scratch folder of the verifier. Nothing was cut.
- After the reset, the Codex form of walk-through c (`LEAD_PROGRAM=codex bash
  docs/proof/dynamic-workflows/story-3-2c.sh`) tests the same risk inside a longer run.
