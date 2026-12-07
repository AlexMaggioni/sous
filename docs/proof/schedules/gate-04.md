# Gate 4: `sous check` names each problem of a schedule

Verdict: passed, at commit d76fef97, and again at 6e158ed8.

> 4. `sous check` names a bad cron line, an unknown key under `on`, a wrong word in `sous:`, an
>    unknown input and a missing required input.

The messages are the ones `DESIGN.md` gives under "The on: block" and "The cron reader".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-04.sh
```

It runs the built `packages/cli/dist/cli.js` in a new temporary folder per case, with its own
`SOUS_HOME`, `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and a clean environment (`world.sh`), and
removes the folders at the end. Each case writes `.sous/workflows/scout.md`, a workflow with one
required input, `team`, and runs `sous check scout` in the project. Each step compares the whole
stdout of `sous check` with the file's path, the count of problems and the problems, and checks the
exit code. Then it runs the two test files through `test/with-temp-home.mjs`. It writes what each
command ran and what came back to [gate-04/run.log](gate-04/run.log), and exits non-zero when any
step fails. It takes about 10 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| A right block passes | step 1: a block with `schedule`, `inputs: { team: platform }`, `hands_off` and `overseer`, and `sous: [run, status]`: exit 0, "<file> is fine." So the cases below fail for the reason they name | passed |
| A bad cron line | step 2, one file per line, each exit 1 with exactly one problem: `0 24 * * *` gives "on.schedule: the hour field has 24, and hours go from 0 to 23." The minute (60), day of month (32), month (13) and day of week (8) ranges, 4 fields, `mon`, `@hourly`, the range `5-1`, the step `*/0`, `5/15` and `1,,2` each give the message the design lists. `0 0 30 2 *` gives "on.schedule matches no time in the next five years." `cron.test.ts`, "a bad line gives its problem with the field and the reason" | passed |
| A cron line without quotes | step 3: `schedule: * * * * *` exits 1 with "The frontmatter is not valid YAML: ...", as the design says it reads as a YAML alias | passed |
| An unknown key under `on` | step 4: `when: daily` gives "on: has the key when, which is not one of schedule, inputs, hands_off and overseer.", and `handsOff` gives the same for handsOff. `on-block.test.ts`, "sous check names each problem of the block" | passed |
| A wrong word in `sous:` | step 5: `sous: [status, dance]` gives "sous: names dance, which is not a sous command. The commands are run, wait, ..., help and version." A member's `sous: [status, _worker]` gives "sous: in member scout names _worker, ...". `sous: status`, a line of the wrong shape, gives "sous: takes false or a list of sous commands." | passed |
| An unknown input | step 6: `on.inputs: { team: platform, colour: red }` gives "on.inputs: scout has no input colour. Its inputs: team." | passed |
| A missing required input | step 7: a block with no `inputs` gives "on.inputs: The input team is required. Give it as --team <value>." With `{ colour: red }` both problems show, in that order. A required input with a default is not missing: exit 0. `on-block.test.ts`, "a scout whose required input on.inputs gives passes sous check" | passed |
| All five in one file | step 8: one file with the bad cron line, the unknown key, the wrong word, the unknown input and the missing input: exit 1, "has 5 problems", each listed | passed |

At 514b24d6, `cron.test.ts` passed 10 of 10 and `on-block.test.ts` 11 of 11.

The script first ran on a `dist` built at 514b24d6, and every step passed. Commit d76fef97 ("Find
the next cron minute after a time in a repeated hour") then changed `cron.ts`, `store.ts`,
`workflow.ts` and `main.ts`. After `pnpm build` at d76fef97 the script ran again, and every step
passed. `cron.test.ts` passed 11 of 11 and `on-block.test.ts` 11 of 11 there. The log is from that
run.

## Could the script fail

In a scratch copy of `dist/`, I let the hour field take 24 (`high: 23` to `high: 24` in `cron.js`)
and dropped the missing input problem (`else if (spec.required)` to `else if (false)` in
`workflow.js`). Steps 2, 7 and 8 failed, and the others passed, as they should. The copy was
deleted, and the code was not changed.
