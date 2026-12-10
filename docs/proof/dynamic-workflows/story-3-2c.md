# Story 3, gate 2c: walk-through c, a hands-off lead, a question and a new instruction

Verdict: passed in the Claude Code form, at commit cd673c99, on 2026-12-10. The Codex form, with
the lead on Codex, is still to run. The Codex account these runs use is at its usage limit until
2026-12-28 18:16 UTC.

> 2. Run each of section 12's three walk-throughs on the built sous, as a person would start it
>    (walk-through a starts with `sous run "Hold a council on ..."`, and so on), with `sous serve
>    --port <free port> --no-open` on the same SOUS_HOME. Check each step of the walk-through
>    against the records, the turns and the command output, allowing for the model's wording and
>    choices, as ticket 7's live tests do: code words, structure, and the records (each helper's
>    program, model, effort, place, parent and why; each note; each question's route; the
>    result). Take screenshots of the page at the walk-through's main points: the lead's page with
>    its helpers, a helper's own page, a question and its answer, and the end. [...] One script
>    per walk-through is fine (story-3-2a.sh and so on) if that is clearer.

Rerun it from the repository root, after `pnpm install` and `pnpm build`. The Claude Code form:

```sh
bash docs/proof/dynamic-workflows/story-3-2c.sh
```

The Codex form, once the limit resets:

```sh
LEAD_PROGRAM=codex bash docs/proof/dynamic-workflows/story-3-2c.sh
```

Each run takes about 66 seconds and uses the person's Claude Code login (and Codex's in the Codex
form). The script exits 0 when every check passed, 1 when one failed, and 2 when a usage limit held
a run. Each form keeps its evidence in `story-3-2c/<form>-form/`, and a rerun replaces it.

## How it runs

`world.sh` makes a temporary folder with a scratch git project, a `SOUS_HOME` and a `TMPDIR` of its
own, and the branch's `sous` on `PATH`. The script commits `db/schema.sql` and `wait.sh`, a script
that sleeps the seconds it is given, and starts `sous serve --port <free port> --no-open` in the
project on the world's sous home. Then the person starts the run:

```sh
sous run --json --hands-off --set harness=claude --set model=sonnet --set effort=low "Rename the users table to accounts. Do these steps in order. ..."
```

The prompt is ticket 7's live walk-through prompt (packages/cli/test/live/walkthroughs.test.ts),
whose four steps make the run repeatable: start the migrator, whose brief says to ask a question
with a handoff to person; rename the table in db/schema.sql and wait; on the question, run
`./wait.sh 30`, write `KEPT-COLUMN: kept old_email for one release` in the notes, and answer with
`sous tell` with any instruction the person sent meanwhile; hand to done with `RENAMED: users to
accounts`.

While the lead runs `./wait.sh` in its turn on the question, the script runs `sous tell <lead>
"Also keep the v1 API route for one release."` as the person. It takes the page shots with
`page-3.mjs` (Chromium through Playwright, on the server's port) at each point, waits for the run
to end, runs `sous wait` and `sous status --tree`, and keeps the records in
[records/](story-3-2c/claude-form/records), the migration in [db/](story-3-2c/claude-form/db) and
the tree in [tree.json](story-3-2c/claude-form/tree.json). `check-3.mjs walk_c` reads the records,
both transcripts, both Claude Code sessions and the tree
([check.txt](story-3-2c/claude-form/check.txt)). The log is
[run.log](story-3-2c/claude-form/run.log). At the end, the script stops the server by its pid and
checks that the port no longer answers. On exit, even after a failed step, it stops the server if
it still runs, stops the worker of any run still going by its pid, and drops the world.

## Cases

The run of 19:13 UTC: the lead is run 20261210-141319-3f36, hands-off, and its helper is migrator
(20261210-141324-0d1c).

| Step of walk-through c | What the run shows | Result |
| --- | --- | --- |
| The person runs `sous run --hands-off "Rename the users table to accounts. ..."`. The lead is `agent` | `sous run` exited 0. The run is hands-off, and its one member is `agent`, on Claude Code, sonnet, low | passed |
| 1. The lead calls `start` for migrator, with a why, and sous replies. The lead waits | one `start` in turn 1, set `["model=haiku", "effort=low"]`. The reply is, word for word, "Started the helper migrator, run 20261210-141324-0d1c: a plain session on Claude Code, haiku, low, since no workflow or agent is named migrator. It shares your folder `<world>`/sous/worktrees/20261210-141319-3f36. ..." | passed |
| The helper's program, model, effort, place, parent and why | `sous status --tree --json` lists the lead, then migrator: a plain session on claude, haiku, low, in the lead's folder. Its `parent` is `agent` of the lead's run, it was made at 19:13:24.177Z, after the lead's call, and `parent.why` is the call's why, "A small helper writes the migration while I rename the table in the schema." | passed |
| 2. migrator calls `handoff` to person with its question, and sous replies | the handoff's message is the question, "The column old_email still has 12 readers. Drop it now, or keep it for one release?", and the reply is, word for word, "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt." | passed |
| 3. The lead's worker sends the question on, sets `asked` and writes a `nobody` line. The lead's note | the question is #2 in the lead's thread, from migrator to agent, by migrator of run 20261210-141324-0d1c. The lead's record has `helpers[0].asked = 2`, and its thread has a nobody line with starter `agent`. The note is, word for word, "The helper migrator, run 20261210-141324-0d1c, asks the question below and waits for your answer. Answer with: sous tell 20261210-141324-0d1c \"<answer>\". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer. Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.", and the question follows it | passed |
| 4. While that turn runs, the person runs `sous tell R "Also keep the v1 API route for one release."`, which prints `Sent to agent.` | exit 0, "Sent to agent." ([person-tell.txt](story-3-2c/claude-form/person-tell.txt)). It is #3 at 19:13:30.018Z, after the lead started `./wait.sh` in turn 2. The lead took it in that running turn, and its thread has a read line for #3 | passed |
| 5. The lead writes what it assumed in the notes and answers with `sous tell H1` in its shell, which prints `Sent to migrator.` | the lead's shell ran `echo "KEPT-COLUMN: kept old_email for one release" >> .sous/notes.md && sous tell 20261210-141324-0d1c "Keep old_email for one release. Also keep the v1 API route for one release."`, which printed "Sent to migrator." The answer has the person's words in it | passed |
| 6. migrator's next turn has the note "The message below is from agent, which started this run." and the answer, in the same session | the answer is #3 in migrator's thread, from person, by agent of the lead's run. migrator read that sentence and the answer in session c6780f12-00e2-4884-ac4c-c231ffa6c04d, the one that had its brief. It wrote db/migrate-001.sql: it renames the table, keeps old_email, and has a comment line on the v1 route | passed |
| 7. migrator hands to done. The lead gets the result with "No helper of yours still works.", hands to done, and R's result ends with the notes | the lead read "The helper migrator, run 20261210-141324-0d1c, is done." and "No helper of yours still works.", with migrator's result after "The message below is from migrator." It renamed the table in db/schema.sql and handed to done once, with sous's reply "Handed to done: the run ends with your message as its result. End your turn now." The result is "RENAMED: users to accounts\n\nNotes:\nKEPT-COLUMN: kept old_email for one release" ([wait.txt](story-3-2c/claude-form/wait.txt)) | passed |
| The lead's page with its helper | [1-lead-with-helper.png](story-3-2c/claude-form/1-lead-with-helper.png): "agent started a helper, migrator, to ..." | passed |
| A question and its answer | [2-question-waits.png](story-3-2c/claude-form/2-question-waits.png): migrator's card reads "Now: Asked agent: The column old_email ...", and the lead's thread reads "migrator asked you, and agent answers in your place, since this run is hands-off." [3-person-tells-the-lead.png](story-3-2c/claude-form/3-person-tells-the-lead.png): the person's message, headed "You to agent". [4-answer-on-helper-page.png](story-3-2c/claude-form/4-answer-on-helper-page.png): on migrator's page, the question and then the answer, headed "agent to migrator" | passed |
| A helper's card and its own page | [5-card-migrator.png](story-3-2c/claude-form/5-card-migrator.png): Why, What ("A plain session"), Settings ("Claude Code, haiku, low effort") and Folder. [6-helper-page-head.png](story-3-2c/claude-form/6-helper-page-head.png): the head "Started by agent in run 20261210-141319-3f36: A small helper writes ..." and the brief headed "agent to" | passed |
| The end | [7-end.png](story-3-2c/claude-form/7-end.png): the lead's message to done and "The run is done. The last message is its result." | passed |

## Program changes

The walk-through does not name the lead's program. The Codex form runs the lead on Codex,
gpt-6-luna, low, so that its `sous tell` runs inside Codex's sandbox, with the world's sous home
outside what Codex lets the lead write without asking, as `~/.sous` is. While Codex is out, the
Claude Code form runs the lead on Claude Code, Sonnet, low. The migrator runs on Claude Code,
Haiku, low, in both forms. Gate 3 proves a Codex lead's `sous tell` from its sandbox, and is
blocked for the same reason ([story-3-3.md](story-3-3.md)).

## Dynamic

No workflow file named the helper or its settings. The world starts with no workflow file, and
after the run the check finds no `workflows` folder in the project or the sous home. The run came
from a prompt, and its one member is `agent`. The migrator came from a `start` call in the lead's
turn 1, and the records match that call: one run, made after it, with its why. The answer came
from the lead's own shell, by `sous tell`, and the migrator's thread records it by `agent` of the
lead's run. The prompt told the lead what to decide, so the model did not choose to keep the
column. It did choose to put the person's words into the answer, as the prompt asks.

## Could the script fail

The last check step copies the records and the tree, breaks one thing in the copy, and runs the
check on it. Each break made `check-3.mjs walk_c` exit 1, with these FAIL lines
([could-fail.txt](story-3-2c/claude-form/could-fail.txt)):

| Break | FAIL lines |
| --- | --- |
| route: the question in the lead's thread is by `person`, not by migrator | sous sent it on to the lead as it was: #undefined, from undefined to undefined, by undefined |
| asked: the lead's record has no `asked` | the lead's record has helpers[0].asked = undefined, the question's seq |
| notes: the result ends before "Notes:" | the result ends with the notes, with the lead's KEPT-COLUMN line: "RENAMED: users to accounts" |
| handed: the reply to migrator's handoff lacks "The answer comes as your next prompt." | the migrator's handoff to person got the reply "Handed to agent, ..." |
| question: the question reads "Drop old_email now?" in both threads | the migrator's handoff to person got the reply ...; the lead's note on the question is, word for word, ... |
| session: migrator's record names the lead's session | the migrator read "The message below is from agent, which started this run."; the migrator took the answer in the session that had its brief, 78f56e2a-...; its 9 answers came from claude-sonnet-5-5; the record says haiku at low |

## Changes to the script during the QA

`check-3.mjs`, which the three walk-throughs share, changed four times during the QA in ways that
touch walk-through c, in this order. The diffs are in
[script-changes-2c.diff](story-3-2-changes/script-changes-2c.diff). None checks less than before.

1. Checks of sous's own words: the `start` reply, the note on the question, the note on the
   result and the reply to the handoff, word for word.
2. Stricter checks: the migrator's handoff to person carries the question as its message and got
   sous's reply word for word, where the check had looked only for its first sentence; the lead's
   note on the question is sous's text word for word, with the question after it; the migrator took
   the answer in the session that had its brief.
3. Their breaks: `handed`, `question` and `session`.
4. The note on a result may come as "An earlier message to you, from `<name>`:" when a later
   message reaches the lead in the same turn, as section 5.4 of the design says, word for word
   (see [story-3-2b.md](story-3-2b.md)).

## Cost and models

| Run | Member | Program, model, effort | Cost |
| --- | --- | --- | --- |
| 20261210-141319-3f36 | agent | Claude Code, sonnet, low | $0.0930 |
| 20261210-141324-0d1c | migrator | Claude Code, haiku, low | $0.0054 |

This run cost $0.0984 ([cost.txt](story-3-2c/claude-form/cost.txt)). Each session's answers came
from the model its record names.

## Findings outside the gate

The gate passes. Two things the page shows don't match the records:

- The end line reads "The run is done. The last message is its result." (packages/view/src/chat/
  entry.tsx:407-412). In a run whose thread has a nobody line, the result is the last message with
  the notes added (packages/cli/src/loop.ts:163). `sous wait` gives "RENAMED: users to
  accounts\n\nNotes:\nKEPT-COLUMN: kept old_email for one release", and 7-end.png shows only
  "RENAMED: users to accounts". The page never shows the notes that are part of the result.
- On migrator's own page, the question is headed "migrator to you" (entry.tsx:27, whose `whoName`
  turns `person` into "you", and the question entry at 306-311), although in a hands-off run sous
  sent it to agent, and agent answered. The lead's page says so: "migrator asked you, and agent
  answers in your place". 4-answer-on-helper-page.png shows both.

## Notes

- The log, the checks and the kept files pass through `redact` in `world.sh`, which cuts paths in
  the real home. The temporary world's paths, under /private/var/folders, stay. No email or token
  is in the files.
- Claude Code keeps each session's file in the person's own Claude config folder, since the
  sessions use the person's login. The check reads them there. They are not copied here.
