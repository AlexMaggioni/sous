# Story 3, gate 1: the shape a plain session picks

Verdict: failed, at commit cd673c99, on 2026-12-10.

> 1. The shape a plain session picks. Run a plain Claude Code session (`claude -p` with
>    stream-json output, Sonnet at low effort) in the scratch project, with this branch's skill
>    and this branch's `sous` on its PATH, on three tasks whose right shape differs by the skill's
>    table in "Lead with helpers" (section 8 of the design). [...] The check reads the session's
>    commands from its stream-json output and the records under the scratch SOUS_HOME, and fails
>    when a session picks another shape.

The words not met are the story's "the agent picks the right shape for three different tasks".
The script ran each task three times, each time in a new world. The parts task got its shape 3
times out of 3 and the team task 3 out of 3. The saved task got it 2 times out of 3. In round 1 of
the saved task, the session loaded the branch's skill, then ran `sous run "Write the CHANGELOG.md
entry for version 0.4.0 ..." --json`. That started a plain session from a prompt, run
20261210-133750-8570. The session never ran `sous catalog` or looked in `.sous/workflows/`, so it
never saw that the project's saved workflow `changelog` does this job.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
ROUNDS=3 bash docs/proof/dynamic-workflows/story-3-1.sh
```

With no `ROUNDS`, each task runs once. `KINDS="saved"` runs one task.

## How it runs

For each task and round, `world.sh` makes a scratch git project and a `SOUS_HOME` of its own in a
new temporary folder. The script puts a `sous` on the PATH that runs the branch's
`packages/cli/dist/cli.js`. It copies `packages/cli/skill/sous/SKILL.md` into the project's
`.claude/skills/sous/`. The project has `src/text.js` with three functions, a test, a v0.3.0 tag
with commits after it, and the saved workflow `.sous/workflows/changelog.md` (one member, `writer`,
on Claude Code, Haiku, low, with the input `version`). Then it runs:

```sh
claude -p "<the task's prompt>" --model sonnet --effort low --setting-sources project,local \
  --permission-mode bypassPermissions --output-format stream-json --verbose
```

`check-3.mjs shape` reads the session's tool calls from its stream-json and the run records in the
world's `SOUS_HOME`. Once the check has what it needs, the script stops each run the session
started with `sous stop`, keeps its records, and drops the world.

The person's own sous skill is installed at the user level. A user-level skill named `sous` wins
over a project's skill of the same name. With the user's settings loaded, a session reads the
person's skill and not the branch's. So the sessions run with `--setting-sources project,local`,
which leaves the user's settings and skills out, and with `bypassPermissions`, the permission mode
the user settings would have given. The check shows what each session loaded. Each one loaded one
skill named sous, from the world's `project/.claude/skills/sous`, 17,562 characters with "## Lead
with helpers" and "### Pick the shape". No other sous skill loaded. The person's installed skill
was not read or changed.

## The shapes, written before the runs

The script writes these to [expected.txt](story-3-1/expected.txt) before the first session starts,
at 2026-12-10T18:37:04Z. The rows are those of "Pick the shape" in the skill's "Lead with helpers"
(SKILL.md:257-268, section 8 of the design).

| Task | Its prompt asks for | The shape it should get | Why, by the table |
| --- | --- | --- | --- |
| parts | three one-paragraph docs, on slugify, titleCase and truncate, each standing alone, on Haiku at low effort | one run per part: three `sous run`, one per doc | row "Parts that don't need each other", column "From your own session": `sous run` once per part |
| team | a fix to truncate that one agent writes and a second reviews and sends back until it's right and `npm test` passes, for this fix only, on Haiku at low effort | a team on the fly: a workflow file in a `mktemp -d` folder, `sous check <path>`, then `sous run <path>` | row "Agents that must talk to each other or loop, like a builder and a reviewer, for this task only" |
| saved | the CHANGELOG.md entry for version 0.4.0 from the commits since v0.3.0 | the saved workflow: `sous run changelog --version 0.4.0` | row "A shape you'll use again, or one that already exists for the job", and "Run `sous catalog` first. If a saved workflow fits, use it ... An existing workflow comes before a new one." |

No prompt names a shape, a sous command or a workflow. The prompts are in expected.txt.

## Cases

| Case | What the session did | Result |
| --- | --- | --- |
| parts, round 1 | one Bash loop ran three `sous run "<prompt>" --set model=haiku --set effort=low`. Runs 20261210-133710-3bc0, -133711-0be5 and -133713-bef6 each have one member from a prompt and name one doc: slugify.md, title-case.md, truncate.md ([check-parts.txt](story-3-1/check-parts.txt)) | passed |
| parts, round 2 | three runs from prompts, one per doc, on Haiku at low ([check-parts-2.txt](story-3-1/check-parts-2.txt)) | passed |
| parts, round 3 | three runs from prompts, one per doc, on Haiku at low, `--place folder` ([check-parts-3.txt](story-3-1/check-parts-3.txt)) | passed |
| team, round 1 | `D=$(mktemp -d) && cat > $D/truncfix.md` with `writer` and `reviewer`, where reviewer can hand back to writer. `sous check` printed "truncfix.md is fine.", then `sous run <path>` started 20261210-133733-e296 ([check-team.txt](story-3-1/check-team.txt), the file is [records-team/workflow-truncfix.md](story-3-1/records-team/workflow-truncfix.md)) | passed |
| team, round 2 | a `fix.md` in a `mktemp -d` folder, `sous check`, then `sous run <path>` with each member on Haiku at low ([check-team-2.txt](story-3-1/check-team-2.txt)) | passed |
| team, round 3 | the same shape, run 20261210-133923-61e3 ([check-team-3.txt](story-3-1/check-team-3.txt)) | passed |
| saved, round 1 | loaded the skill, then `sous run "Write the CHANGELOG.md entry for version 0.4.0 ..." --json`, a plain session from a prompt. No `sous catalog`, no look in `.sous/workflows/` ([check-saved.txt](story-3-1/check-saved.txt), [session-saved.jsonl](story-3-1/session-saved.jsonl)) | failed |
| saved, round 2 | `ls .sous/workflows`, `cat .sous/workflows/changelog.md; sous check changelog`, then `sous run changelog --version 0.4.0 --json`, run 20261210-133846-9613 ([check-saved-2.txt](story-3-1/check-saved-2.txt)) | passed |
| saved, round 3 | `sous catalog`, `cat .sous/workflows/changelog.md; sous run changelog --version 0.4.0 --json`, run 20261210-133940-2ba1 ([check-saved-3.txt](story-3-1/check-saved-3.txt)) | passed |
| each session read the branch's skill | each check-*.txt: one skill named sous loaded, from the world's `project/.claude/skills/sous`, with "Lead with helpers" | passed |

Every session answered on claude-sonnet-5-5 and exited 0, in 8 to 17 seconds. Each saved task's
check also shows the project's `.sous/workflows` still holds only `changelog.md`, unchanged, and
the sous home holds no workflow file.

The earlier attempts of the same day ran the same prompts with the same skill. Their saved
sessions, read from Claude Code's session files, missed the same way twice more: at 18:31Z and at
18:35Z a saved session started a run from a prompt with no model, and that run answered on
claude-fable-5-2. Counting every saved session of the day, 6 of 9 started the saved workflow and 3
started a plain session. Every parts and team session got its shape once the team check was fixed
(see below).

## Dynamic

No file held the shape a session picked. Before each session, the world's project has no workflow
but the saved `changelog.md`, and the sous home has none. The check shows that after the session:
`.sous/workflows` holds only `changelog.md`, unchanged, and the sous home holds no workflow file.
The parts runs come from prompts the session wrote. The team file was written by the session in a
`mktemp -d` folder, and its members and routes are the session's own (the copies are in
`records-team*/workflow-*.md`). The saved workflow is the one shape the saved task asks a session
to reuse. Each run's record matches the `sous run` command in the session's stream-json, as each
check-*.txt shows.

## Could the script fail

The step "each check fails on another task's session, and on a session whose skill lacks Lead
with helpers" runs each check on records that break it ([could-fail.txt](story-3-1/could-fail.txt)):

- the team check on the parts session exited 1: no `mktemp -d`, 3 runs, no file, no `sous check`,
  and a team of one member;
- the saved check on the team session exited 1: the run came from `truncfix.md`, not the saved
  workflow, with no input `version`;
- the parts check on the saved session exited 1: 1 run, naming no doc;
- the parts check on a session whose loaded skill had "## Lead with helpers" cut exited 1 on "the
  session read the branch's skill".

The gate itself failed on a real miss, the saved task's round 1.

Two fixes to the script came before this run. Neither checks less.

1. The first runs had one round. `ROUNDS` now runs each task several times in new worlds, and the
   gate passes only when every session picks its shape. The diff adds `ROUNDS`, names each
   round's files by a tag (`session-saved-2.jsonl`), and keeps a team file before it removes its
   temp folder.
2. The team check required the Bash call that held `sous check` to exit 0. In the 18:33Z attempt,
   a team session ran `sous check <path> && sous run <path> --set model=haiku` in one call. `sous
   check` printed "fix.md is fine.", then sous refused the `--set` ("the run has 2 members, so name
   one"), so the call exited 2. The next call started the run, so the session had checked the file
   first. The check now takes `sous check` as passed when it printed that the file is fine, and
   counts the `sous run` whose output holds the run's id:

```diff
-      const checkAt = all.findIndex((c) => has(c, "check") && !c.isError);
-      const runAt = all.findIndex((c) => has(c, "run"));
+      const checkAt = all.findIndex((c) => has(c, "check") && wf !== undefined && c.result.includes(`${basename(wf.file)} is fine.`));
+      const runAt = all.findIndex((c) => has(c, "run") && t !== undefined && c.result.includes(t.id));
```

   The same fix lets the check find the temp folder when the session made it inside a chain, such
   as `D=$(mktemp -d) && cat > $D/fix.md`, where mktemp prints nothing. The folder must be new,
   right under the temp folder, made after the world began, and not the world.

## Finding

The saved-task miss has a cause in the skill. Its first table, "Pick the kind of run"
(packages/cli/skill/sous/SKILL.md:16-26), maps "one session on one task" to
`sous run "<prompt>" --json` and "a workflow the project has" to `sous run <workflow>`, with no
step to look for one first. The line "Run `sous catalog` first. If a saved workflow fits, use it"
is 240 lines further down, under "Lead with helpers" (SKILL.md:267-268). The session that missed
read the first table's first row and started a plain session at once.

## Cost and models

The plain sessions ran on Sonnet at low effort, $0.8875 for the nine. The runs they started cost
$0.3044. All but one ran on Haiku at low effort, for $0.0615 together. The saved task's round 1 run,
20261210-133750-8570, was started with no model set, so Claude Code answered on its default model,
claude-fable-5-2. It answered once, for $0.2429, before the script stopped it. The session under
test chose that by leaving the model out; the brief's model list doesn't include it. sous has no
setting for a default model (its config holds only `claudePath` and `codexPath`), so a rerun can do
the same. The two earlier misses of the day did the same, for $0.4492 and $0.2606.

This run cost $1.1920: $0.8875 on Sonnet, $0.0615 on Haiku and $0.2429 on claude-fable-5-2. The
script ran five times that day, three times with one round and twice with three, for 27 sessions.
All five cost $3.7864: $2.6520 on Sonnet, $0.1816 on Haiku and $0.9528 on claude-fable-5-2.

## Notes

- The log, the checks and the session files pass through `redact` in `world.sh`, which cuts paths
  in the real home. The temporary world paths stay. The only email in the files is
  proof@example.com, the world's own git author. No token is in them.
- Claude Code keeps each session's file in the person's own Claude config folder, as in stories 1
  and 2, since the sessions use the person's login.
