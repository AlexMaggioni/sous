# Gate 5: on, off, the list and the hold

Verdict: passed, at commit 6ad0888b, and again at 79188a23 and 6e158ed8. At d76fef97 the firing
waited for stage 3, which adds `sous _round`. Steps 7 and 8 now prove it.

> 5. A schedule fires nothing until it is on. `on`, `off` and the list work, with `--json`. An edit
>    to the `on:` block holds it until the next turn-on.

The messages and the file's shape are the ones `DESIGN.md` gives under "The state file", "Turning
it on and off", "The hold" and the awake notice under "The timer and the awake file". The firing
follows "The round" and "A round on a given clock".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-05.sh
```

It runs the built `packages/cli/dist/cli.js` in a new temporary folder per case, with its own
`SOUS_HOME`, `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and a clean environment (`world.sh`), and
removes the folders at the end. The workflow `tri` runs hourly, `0 * * * *`, with `on.inputs: {
label: bug }`. `sous schedule on` reads the real clock, so the script compares each time to the
clock around the call: `since` lies between the times before and after the call, `handled` is the
start of the minute of `since`, and "next at" is the next matching minute after `since`, or after
the call for the list. It works these out itself in node, in the same environment as sous, and
works out the hash itself too. Steps 7 and 8 fire on a fake clock, `sous _round --at <time>`, with
the fake programs as the agents, and step 8 runs in Tokyo time, which has whole hours. Nothing
waits on the real clock. Then it runs the three test files through `test/with-temp-home.mjs`. It
writes what each command ran and what came back to [gate-05/run.log](gate-05/run.log), and exits
non-zero when any step fails. It takes about 60 seconds on a quiet machine.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The list with nothing | step 1: "No schedules.", exit 0. `--json` is `{"awake":null,"schedules":[]}`. No `schedule-state.json` is written | passed |
| The list before `on` | step 2: "tri in <project>, 0 * * * *: off." and the home's `digest` the same, from `<home>/workflows`. A workflow with no block is not listed. `--json` gives each with `project`, `workflow`, `file`, `cron` and `state` off, and no `next` | passed |
| `on` | step 2: exit 0, "The schedule of tri is on in <project>. It runs next at <YYYY-MM-DD HH:MM>." then the awake notice, nothing on stderr | passed |
| The state file | step 2: `schedule-state.json` has only the key `schedules`, with one entry of exactly `project` (the absolute folder), `workflow` ("tri"), `on` (true), `hash`, `since` and `handled`. `hash` is the SHA-256 of `{"handsOff":false,"inputs":{"label":"bug"},"schedule":"0 * * * *"}`, worked out by the script. `since` is an ISO time in UTC from the call. `handled` is the start of its minute. The log prints the file | passed |
| `on` again, and `on --json` | step 2: the same block changes nothing, byte for byte. `on --json` prints one object with `project`, `workflow`, `file`, `cron`, `state` on and `next`, the next hour, with no `awake`, no notice and nothing on stderr | passed |
| The list, on | step 2: "tri in <project>, 0 * * * *: on, next at <time>.", digest off, then the notice. `--json`: `awake` null, tri on with `next`, digest off with none. The list changes nothing in the file | passed |
| `off` | step 2: "The schedule of tri is off in <project>.", exit 0. The entry has `on` false, and the rest stays as it was. The list shows it off with no notice. `off` again and `off --json` (state off, no `next`) change nothing. `off digest`, which has no entry, prints the same line and writes nothing | passed |
| `on` after `off` | step 2: the same hash, a new `since` from the call, `handled` its minute | passed |
| The awake notice | step 3: with no `serve.json`, and with a beat 100 seconds old, the notice is the last line under `on` and the list, and `--json` has `awake` null and no notice. With a beat written by hand now, and 80 seconds ago, there is no notice under `on` or the list, and `--json` gives `awake` as the beat and the URL. With every entry off and no `serve.json`, the list prints no notice | passed |
| An edit of the block holds it | step 4: a real run on the fakes is the entry's `lastRun`, and one skip is written into the file by hand, since the round does not exist yet. A cron line of `30 * * * *` gives "tri in <project>, 30 * * * *: held. Its last run <id> is done. The on: block of tri changed since it was turned on. Run sous schedule on tri in <project> to accept it.", and `--json` gives `state` held, `held` the reason, the new cron line and no `next`. A changed input, `hands_off: true` added, and the block removed (then the line has no cron line) each hold it. A frontmatter that is not YAML holds it with "The frontmatter of tri cannot be read, so neither can its schedule. The frontmatter is not valid YAML: ...". The list stores nothing for the hold | passed |
| What does not hold | step 4: a comment, new spacing, `"bug"` in quotes and `hands_off: false` leave it on, and `on` then changes nothing. A problem elsewhere in the file, `sous: [dance]`, leaves it on while `sous check` exits 1. The file put back as it was is on again with no turn-on. An entry that is off is never held | passed |
| The next turn-on ends the hold | step 4: `sous schedule on tri` on the held entry says it runs next at the next :30. The entry gets the new block's hash, a new `since`, `handled` its minute, and keeps `lastRun` and the skip. The list shows it on, with the last run and the skip | passed |
| Paths under the home folder | step 5: a project under `HOME` shows as `~/code/app` in the list and in the hold's reason. `--json` keeps the absolute path | passed |
| Wrong calls | step 6: a path, `.sous/workflows/tri.md` or `a/tri`, exits 2 with "sous schedule on takes a workflow's name, such as triager, not a path." (and `off`). No such workflow exits 2 with "No workflow nope in <project> or in <home>/workflows." No block exits 1 with "plain has no on: block, so it has no schedule." A file with problems exits 1 and prints them as `sous check` does, and under `--json` they go to stderr with stdout empty. A wrong word, and `on` with no name, exit 2 with "sous schedule takes on <workflow>, off <workflow>, or nothing." A `schedule-state.json` that does not parse stops the list, `on`, `off` and `--json` with exit 1 and "<home>/schedule-state.json cannot be read: ...", and stays as it is. One of the wrong shape says "it must be an object whose schedules key is a list." | passed |
| A schedule fires nothing until it is on | step 7: three hourly workflows. `never` is never turned on, `offed` is turned on then off. A round a day ahead, at 2026-12-08T03:07:47Z, prints no id, the home holds no run, and "schedule-state.json has only offed, off, and no lastRun". `live` is then turned on, and a round a day after its turn-on prints one id, `20261206-220747-bfa4`. "run 20261206-220747-bfa4 is of live, and its mark names live", and "only live has a lastRun, the run" | passed |
| The hold stops the firing until the next turn-on | step 8: `tri` is turned on at `0 * * * *`, then its cron line becomes `30 * * * *`, and the list shows it held. A round 3 hours 45 minutes on, at 06:52Z, prints no id. `handled` moves to the round's minute, there is no skip, and the entry is still on. After `sous schedule on tri`, a round at 04:35Z prints one id, whose minute is 04:30Z | passed |

At 514b24d6, `schedule-on-off.test.ts` passed 20 of 20 and `schedule-list.test.ts` 10 of 10. At
6ad0888b they passed 20 of 20 and 10 of 10, and `round-fire.test.ts` passed the 2 tests the script
picks, "a schedule never turned on fires nothing" and "a schedule turned on and then off fires
nothing".

The script first ran on a `dist` built at 514b24d6, and every step passed. Commit d76fef97 ("Find
the next cron minute after a time in a repeated hour") then changed `cron.ts`, `store.ts`,
`workflow.ts` and `main.ts`. After `pnpm build` at d76fef97 the script ran again, and every step
passed. `schedule-on-off.test.ts` passed 20 of 20 and `schedule-list.test.ts` 10 of 10 there.

At 6ad0888b, after `pnpm build`, step 7 was rewritten as the firing case and step 8 was added after
two runs. The script ran four times there, and every step passed each time, so step 8 passed in
two runs. Its printed lines changed between those two, and its checks did not. The log is from the
last run.

## Could the script fail

At d76fef97, in a scratch copy of `dist/schedules.js`, one change at a time:

- The hash test of the hold replaced by `false`: steps 4 and 5 failed.
- `AWAKE_MS` from 90 to 900 seconds: step 3 failed.
- `handled` written as `since` itself, not the start of its minute: steps 2 and 4 failed.

At 6ad0888b, the same way:

- The round no longer passes over an entry that is off, at the start and under the lock: step 7
  failed with "WANT no id".
- The round no longer stops at a hold: step 8 failed with "WANT no id, got: 20261207-120646-dff0".

The other steps passed each time. The copy was deleted, and the code was not changed.

## Coverage

- `lastRun` and the skip in step 4 are written into `schedule-state.json` by hand, as the tests
  do. The run they name is a real run. Steps 7 and 8 have the round write them.

The script ran again at 79188a23, after `pnpm build`, with stage 3's review fixes and stage 4's
first ticket in the tree. Every step passed. The log is from that run.
