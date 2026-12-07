# Gate 1: a member's `sous:` line refuses what it leaves out

Verdict: passed, at commit 800971a4, and again at 6e158ed8.

> 1. A member with `sous: [status]` that calls `sous discard` gets exit code 2 and the message. With
>    no line it may. With `sous: false` only `help` and `version` work. A member's line wins over
>    the top line. The limits come from the record, so an edit of the workflow file during the run
>    changes nothing.

The message is the one `DESIGN.md` gives under "The check": "The member triager may call sous
status. sous discard is not one of them.", after "sous: ".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-01.sh
```

It runs the built `packages/cli/dist/cli.js` on the fake claude and codex of `test/fakes`, each case
in a new temporary folder with its own `SOUS_HOME`, `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and a
clean environment (`world.sh`), and removes the folders at the end. Then it runs the two test files
through `test/with-temp-home.mjs`. It writes what each command ran and what came back to
[gate-01/run.log](gate-01/run.log), and exits non-zero when any step fails. It took about a minute.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| A member with `sous: [status]` runs `sous discard` in its own turn's shell | gate-01.sh step 1: the fake claude's turn runs `sous discard "$SOUS_RUN_ID"`. Exit 2, stderr `sous: The member triager may call sous status. sous discard is not one of them.`, and the run's thread has the note "The member triager called sous discard, which its sous: line does not allow. It may call sous status." The run is still there | passed |
| The same member, by its marker, and `sous status` still works | step 1: `SOUS_MEMBER=triager SOUS_RUN_ID=<run> sous discard <run>` exits 2 with the same line; `sous status <run>` exits 0 and names the run. `sous-line.test.ts`, "a member whose line lists status is refused sous discard..." | passed |
| With no line the member may | step 2: `sous status`, `sous log` and `sous discard` exit 0 under the marker, and the run is gone. `sous-line.test.ts`, "a member under no line may call any command" | passed |
| With `sous: false` only `help` and `version` work | step 3: `sous help`, `--help`, `-h`, `version` and bare `sous` exit 0 and print their text. `status`, `log`, `discard`, `run`, `check`, `wait`, `tell`, `stop`, `resume`, `approve`, `schedule`, `service` and `_worker` each exit 2 with `sous: The member quiet may not call sous, other than sous help and sous version. sous <word> is refused.` `sous-line.test.ts`, "a line of false, [] or only help and version..." | passed |
| A member's line wins over the top line | step 4: under top `sous: false`, `lead` with `[status]` may call `sous status` and is refused `discard` with the list message, and `other` with no line of its own is refused `status`. Under top `[status, log]`, `lead` with `false` is refused `status`, and `other` may call `sous log` and is refused `discard` with "may call sous status and sous log". `sous-line.test.ts`, "a member's own line wins over the top line, in both directions" and "the setup member and the overseer get the top line" | passed |
| An edit of the workflow file during the run changes nothing | step 5, on a run with `place: folder` so the member works where the file is. The run waits for the person, the person removes the `sous:` line from the file (`sous check` says it is fine), and after `sous tell` the member's next turn runs `sous discard`: exit 2 with the same message. Then the member's own turn deletes the line with `sed` (0 lines left) and calls `sous discard`: exit 2 again. The record still says `["status"]`, and the thread has two notes. The other way, a running member with no line whose file gains `sous: false` calls `sous status` in its next turn: exit 0, no note | passed |
| The record keeps the lines; `sous check` and `sous run` read the key | `sous-line-check.test.ts`, 6 of 6, among them "a run's record keeps the top line and the member's line" | passed |

`sous-line.test.ts` passed 12 of 12 and `sous-line-check.test.ts` 6 of 6.

## Could the script fail

I ran gate-01.sh once against a scratch copy of `dist/` whose `limits.js` let every listed line
pass (`line.includes(name)` replaced by `true`). Steps 1, 4 and 5 failed, and steps 2 and 3 passed,
as they should, since that change leaves `sous: false` and no line as they were. The copy was
deleted, and the code was not changed.

## Coverage

- The test for the edit, "the check reads the run's record, so a workflow file that loses its line
  changes nothing", edits the file after the run ended, not while it runs, and through the test,
  not from the member's shell. It still fails if the check reads the file, so it guards the
  behavior. The "during the run" and "by the member's own shell" forms are proven only by
  gate-01.sh step 5.
- The full list of commands refused under `sous: false` is only in gate-01.sh step 3. The tests
  refuse `discard` and pass the help and version forms.
