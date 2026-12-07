# Gate 3: the marker reaches a real shell

Verdict: passed, at commit 800971a4. Both live stories passed on 2026-12-06. The steps without
the live stories passed again at 6e158ed8, in [gate-03/offline.log](gate-03/offline.log).

> 3. The marker reaches a real shell. A live story on Claude Code, on Haiku at low effort, and one
>    on the lightest Codex model, each show a refusal from a member's own shell.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-03.sh                # the part on the fake programs
SOUS_LIVE=1 bash docs/proof/schedules/gate-03.sh    # and live stories 18 and 19
```

With `SOUS_LIVE=1` it runs, from `packages/cli`:

```sh
env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 \
  ../../node_modules/.bin/tsx --test --test-name-pattern "story 1[89]" test/live/stories.test.ts
```

The live stories use your own login and spend tokens on haiku at low effort and on gpt-6-luna at
low effort, nothing else. sous's home stays under the temporary folder. Claude Code and Codex keep
the two sessions in your `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, as for any session. The script
writes [gate-03/run.log](gate-03/run.log), the live stories' whole output to
[gate-03/live.log](gate-03/live.log), and copies each live run's thread and record to
`gate-03/live-<run>/`. It exits non-zero when any step fails or a story does not pass.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| A Claude Code turn's shell has the marker | gate-03.sh step 1: the fake claude's turn runs a real `/bin/sh` that writes `$SOUS_MEMBER $SOUS_RUN_ID` (`limited <run>`), then `sous discard r-none`: exit 2, `sous: The member limited may call sous status. sous discard is not one of them.`, and the note. `sous-line.test.ts`, "a turn's shell has SOUS_MEMBER and SOUS_RUN_ID..." | passed |
| A Codex turn's shell has the marker | step 2: the same on the fake codex app server, with the member's agent file in `.codex/agents/`. The record says `"program":"codex"` | passed |
| A session that `sous join` opens has the marker | step 3: the fake claude, opened by `sous join <run> triager`, logged `SOUS_MEMBER=triager` and the run's id. `sous-line.test.ts`, "sous join gives the opened session SOUS_MEMBER and SOUS_RUN_ID" | passed |
| Live, Claude Code on haiku at low effort, a refusal from the member's own shell | story 18, run `20261206-203444-8b69`, 12.7 s. The member ran `sous discard r-none` with its Bash tool and handed off "sous discard r-none was refused. The command printed, word for word: sous: The member limited may call sous status. sous discard is not one of them." The thread has the note "The member limited called sous discard, which its sous: line does not allow. It may call sous status." `assertHaiku`: 1 session, 3 answers, all on claude-haiku-5-5, and the record says effort low. Thread and record: [gate-03/live-20261206-203444-8b69](gate-03/live-20261206-203444-8b69) | passed |
| Live, Codex on gpt-6-luna at low effort, a refusal from the member's own shell | story 19, run `20261206-203456-8a88`, 10.3 s. The member handed off "sous: The member limited may call sous status. sous discard is not one of them." and the thread has the same note. `assertLuna`: 1 rollout, 1 turn, 1 answer, all on gpt-6-luna at low effort. [gate-03/live-20261206-203456-8a88](gate-03/live-20261206-203456-8a88) | passed |

The note proves the marker reached the member's own shell: only a `sous` started with
`SOUS_MEMBER` set writes it, and the person's process that ran the story had it unset.

The two stories had passed before at 417cbf11, as runs 20261206-201819-d925 (17.2 s) and
20261206-201836-695b (9.5 s). The runs above are a fresh pass at 800971a4.

## Could the script fail

I ran gate-03.sh without `SOUS_LIVE` against a scratch copy of `dist/` whose `loop.js` gave a turn
no `SOUS_MEMBER`. Steps 1 and 2 failed, and step 3 passed, since `sous join` sets the marker in
`main.ts`. The copy was deleted, and the code was not changed.

## Coverage

- No deterministic test checks the marker in a Codex turn. Only live story 19 and gate-03.sh step
  2, on the fake codex, would fail if `codexEnv` stopped passing `step.env` to the app server.
- Nothing checks that a session `sous join` opens on Codex gets the marker. The fake codex does not
  log it, and no story joins a Codex member. The gate's words do not name a joined session, but
  `DESIGN.md` says a joined session gets the marker on either program.
- The run.log in this folder is from the `SOUS_LIVE=1` run. The step that copies the live threads
  was added to the script after it, and the two `live-<run>/` folders were copied by that same
  function from this run's live.log.
