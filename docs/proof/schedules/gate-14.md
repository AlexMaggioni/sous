# Gate 14: the docs describe both features, and the scouts pass `sous check`

Verdict: passed, at commit 2c428ea9, and again at 6e158ed8. The first run, at 5c928441, failed at
step 9, since the help said nothing of the `sous:` line. Decision 73 added it, and every step
passes.

> 14. The changelog, the skill, the help and `examples/README.md` describe both features. The
>     Linear and GitHub scouts pass `sous check`.

The two features are the `sous:` line, which limits the `sous` commands a member may call, and
schedules: the `on:` block, `sous schedule`, `sous service` and the round in `sous serve`. The
facts each doc must give are the ones `DESIGN.md` lists under "The docs (stage 7)", and the scouts
are the ones under "The scout examples (stage 7)".

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-14.sh                # stops at the first failed step
KEEP_GOING=1 bash docs/proof/schedules/gate-14.sh   # runs every step
```

The script reads the 0.2.0 (unreleased) section of `CHANGELOG.md`, `packages/cli/skill/sous/SKILL.md`
and `examples/README.md`, each flattened to one line so a phrase that wraps still matches. It
looks for each fact as a phrase, word for word, and names each one missing. Where a doc gives a
number or a name, it checks the code has the same: the 30 seconds of the round (`EVERY` in
`serve.ts`), the service's label and unit (`service.ts`), the bound and wait of recovery
(`recovery.ts`), the refusal's start (`limits.ts`) and the notice "Nothing fires schedules now"
(`schedules.ts`). Then it runs the built `packages/cli/dist/cli.js` in a new temporary folder per
step, with its own `SOUS_HOME`, `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and a clean environment
(`world.sh`), and removes the folders at the end. It runs `sous help` and `sous check` only, so
it starts no run and spends no tokens. It writes what each command ran and what came back to
[gate-14/run.log](gate-14/run.log), and exits non-zero on a failed step. It takes under a second.

`dist` was built from the code at 2c428ea9, and the log is from `KEEP_GOING=1` at that commit.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| The changelog describes the `sous:` line | step 1: "A `sous:` line, at the top of a workflow or on a member, sets which `sous` commands a member may call from its shell", "`false` for none, or a list such as `[run, status]`", "A refused call exits 2, and the run's thread gets a note", `SOUS_RUN_ID` and `SOUS_MEMBER`, and "A helper whose workflow has no top line takes its starter's line" | passed |
| The changelog describes schedules, `sous schedule` and the round | step 2: "### Schedules", "A workflow with an `on:` block runs on a schedule", "a cron line of five fields in the machine's local time", "`inputs`, `hands_off` and `overseer`", the command line `sous schedule [on\|off <workflow>] [--json]`, "While `sous serve` runs, it checks the schedules each 30 seconds" (`EVERY = 30_000`), the skip, "it fires once, for the last of them", the hold after an edit, and the notice when nothing is awake | passed |
| The changelog describes `sous service`, recovery and the scouts | step 3: `sous service install\|uninstall\|status [--json]`, the launchd agent `run.sous.serve` and the systemd unit `sous-serve.service` (as `LABEL` and `UNIT` in `service.ts`), uninstall and status, "`sous serve` resumes a run whose worker died", "at most three times and at least a minute apart" (`BOUND = 3`, `WAIT_MS = 60_000`), and "Three scout examples", for textkit, Linear and GitHub | passed |
| The skill describes the `sous:` line | step 4: "`sous: [run, status]` on a member, or at the top, lets it call only those `sous` commands from its shell, and `sous: false` none", "No line means any command", the top line as the default, the exit 2 with "The member <name> may" (both refusals in `limits.ts` start so), and "never unset `SOUS_MEMBER` or `SOUS_RUN_ID`" | passed |
| The skill says how to turn a schedule on | step 5: "## Run it on a schedule", the `on:` block with a quoted cron line and `hands_off: true`, `sous schedule on <name>`, `off` and the list, "A schedule fires only while `sous serve` runs", what to say on "Nothing fires schedules now", and "Install the service only when the user asks" | passed |
| The skill says how to write a scout | step 6: "A scout is a workflow on a schedule that finds work and starts a run for each item with `sous run <workflow> --ticket "<text>"`", "Give it `place: folder` and `sous: [run, status]`, and `hands_off: true` in its `on:` block", the claim before the run, and the three example scouts | passed |
| The help has the `schedule` and `service` lines | step 7: `sous help` exits 0, with nothing on stderr, and has the whole lines `  sous schedule [on\|off <workflow>] [--json]   turn a workflow's schedule on or off, or list them` and `  sous service install\|uninstall\|status [--json], sous version   sous serve at login; the version` | passed |
| The help stays at 24 lines of at most 100 columns | step 8: measured 24 lines, the longest 100 columns | passed |
| The help describes the `sous:` line | step 9: the line "Members call handoff(to, message) and start(name, prompt) for a helper; sous: limits their commands." The 24 lines are in the log | passed |
| `examples/README.md` describes the three scouts, with both features | step 10: the textkit scout "runs at the top of each hour, hands-off", claims a ticket with `Status: In progress`, "Its `sous: [run, status]` line lets it call only those two commands", leaves TK-3 at `Status: Backlog`, and `sous schedule on scout` "while sous serve runs". `linear-scout.md` through the Linear MCP server, its inputs `linear_team` and `workflow`. `github-scout.md` with the label `sous`, `sous-claimed`, and its inputs `label` and `workflow`. "set its inputs in its `on:` block", `sous schedule on linear-scout`, and `gh` under `sous service`. The three files exist | passed |
| The Linear and GitHub scouts pass `sous check` | step 11: the two files, as written, alone in a new git project. `sous check linear-scout` and `sous check github-scout` each exit 0 with "<file> is fine." and no stderr. The home holds no run | passed |
| The textkit scout passes `sous check` | step 12: a copy made by `examples/setup-textkit.sh`. `sous check scout` exits 0 with "<file> is fine." and no stderr. The copy has no change and the home holds no run | passed |

## The gap, now closed

The gate's words are "the help ... describe[s] both features". At 5c928441, `sous help` described
schedules with its `sous schedule` and `sous service` lines, and nothing of the `sous:` line,
since `DESIGN.md`'s "The docs (stage 7)" asked the help only for those two command lines. Decision
73 rewords the help's line on what members call so that it names the `sous:` line, and the help
keeps its 24 lines. `sous-line.test.ts` tests it, and step 9 passes.

At 2df52116, step 6's sentence changed with the skill. The skill had put `hands_off: true` beside
`place:` and `sous:`, but `hands_off` is a key of the `on:` block only.

## Could the script fail

In a scratch copy of the repository, one change at a time:

- The bar at 99 columns: step 8 failed, with "measured: 24 lines, the longest 100 columns (bars:
  24 lines, 99 columns)".
- The changelog says "at most four times": step 3 failed, with "MISSING: at most three times and
  at least a minute apart".
- `BOUND = 4` in `recovery.ts`: step 3 failed, with "WANT in packages/cli/src/recovery.ts: const
  BOUND = 3;".
- The skill says "Have it take each item": step 6 failed, with "MISSING: Have it claim each item
  before it starts the run".
- `examples/README.md` without the textkit scout's `sous:` sentence: step 10 failed.
- `linear-scout.md` without `inputs: { linear_team: ENG }`: step 11 failed, with exit 1.
- textkit's `scout.md` with `sous: [run, dance]`: step 12 failed, with exit 1.
- At 5c928441, the help's last line, "check exits 1 on a problem.", changed to "A sous: line
  limits a member's commands.": step 9 passed, and so did every other step. This showed that a
  `sous:` line fits in the help, before decision 73 added one.

Each other change failed only its own step. The copy was
deleted, and the code was not changed.

## Coverage

- The script checks phrases word for word, so a doc that says the same fact in other words fails
  it. That is a failure of the script, and the fix is to change the phrase, never to drop it.
- `docs/reference.md` and `README.md` are not part of the gate, and the script does not read them.
