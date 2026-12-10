# Story 3, gate 2b: walk-through b, best of three

Verdict: passed, at commit cd673c99, on 2026-12-10. Every role in walk-through b runs on Claude
Code, so this walk-through has no Codex form.

> 2. Run each of section 12's three walk-throughs on the built sous, as a person would start it
>    (walk-through a starts with `sous run "Hold a council on ..."`, and so on), with `sous serve
>    --port <free port> --no-open` on the same SOUS_HOME. Check each step of the walk-through
>    against the records, the turns and the command output, allowing for the model's wording and
>    choices, as ticket 7's live tests do: code words, structure, and the records (each helper's
>    program, model, effort, place, parent and why; each note; each question's route; the
>    result). Take screenshots of the page at the walk-through's main points: the lead's page with
>    its helpers, a helper's own page, a question and its answer, and the end. [...] One script
>    per walk-through is fine (story-3-2a.sh and so on) if that is clearer.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-3-2b.sh
```

It takes about 40 seconds and uses the person's Claude Code login. It exits 0 when every check
passed, 1 when one failed, and 2 when a usage limit held a run. It keeps its evidence in
`story-3-2b/`, and a rerun replaces it.

## How it runs

`world.sh` makes a temporary folder with a scratch git project, a `SOUS_HOME` and a `TMPDIR` of its
own, and the branch's `sous` on `PATH`. The project has `test/cache.test.js`, which needs a
`src/cache.js` that does not exist yet, and the agent file `.claude/agents/builder.md` (Claude
Code, Haiku, low). The script runs `sous catalog`, starts `sous serve --port <free port> --no-open`
in the project on the world's sous home, and then the person starts the run:

```sh
sous run --json --set model=sonnet --set effort=low "Best of three: get test/cache.test.js to pass, and keep the best of three tries. Do these steps in order. ..."
```

The prompt is ticket 7's live walk-through prompt (packages/cli/test/live/walkthroughs.test.ts),
whose six steps make the run repeatable: add a case to the test and commit it, start three
`builder` helpers in worktrees in one turn, wait, look at each branch with four commands, merge one
with `git merge --ff-only`, and hand to done with `TOOK: <branch>` and `NOT TAKEN: ...`.

The script waits for the three builders, takes the page shots with `page-3.mjs` (Chromium through
Playwright, on the server's port), waits for the run to end, runs `sous wait` and `sous status
--tree`, and keeps the records in [records/](story-3-2b/records), the tree in
[tree.json](story-3-2b/tree.json) and the branches in [git.txt](story-3-2b/git.txt).
`check-3.mjs walk_b` reads the records, the lead's transcript, the lead's Claude Code session, the
tree and the git branches ([check.txt](story-3-2b/check.txt)). Then the person runs `sous discard
<lead>`. The log is [run.log](story-3-2b/run.log). At the end, the script stops the server by its pid and
checks that the port no longer answers. On exit, even after a failed step, it stops the server if
it still runs, stops the worker of any run still going by its pid, and drops the world.

## Cases

The run of 19:13 UTC: the lead is run 20261210-141320-bd06, and its helpers are builder
(20261210-141328-c852), builder-2 (20261210-141329-edf8) and builder-3 (20261210-141330-cd70).

| Step of walk-through b | What the run shows | Result |
| --- | --- | --- |
| The lead is `agent` of run R, in the worktree `.../worktrees/R` on `sous/R`. The project has an agent file | `sous run` exited 0. The lead runs on Claude Code, sonnet, low, in `<world>`/sous/worktrees/20261210-141320-bd06 on sous/20261210-141320-bd06. `sous catalog` lists `builder claude haiku project` | passed |
| 1. The lead commits what the builders must see | `git add test/cache.test.js && git commit ...` in the lead's shell before its first `start`. Each builder's branch has the new case | passed |
| 2. It calls `start` three times in one turn, with `"place": "worktree"`, and the replies number the helpers | three calls in turn 1, each named `builder`. The replies name builder, builder-2 and builder-3. The second is, word for word, "Started the helper builder-2, run 20261210-141329-edf8: the agent builder on Claude Code, haiku, low. It works in `<world>`/sous/worktrees/20261210-141329-edf8 on the branch sous/20261210-141329-edf8, made from your last commit. Your uncommitted changes are not in it. Its result comes to you as a message from builder-2. Go on with your work, or end your turn without a handoff to wait for the result." | passed |
| Each helper's program, model, effort, place, parent and why | `sous status --tree --json` lists the lead, then the three. Each is the agent builder on claude, haiku, low, in a worktree of its own on sous/`<its run>`. Each run's `parent` is `agent` of the lead's run, it was made after the lead's call, and `parent.why` is the call's why, such as "Builder try 2 of 3 for src/cache.js." | passed |
| 3. Each builder commits, and three results come, one per turn, each naming the branch and the folder | builder committed 4ec3225, builder-2 1bb8c23 and builder-3 af0e924, each "Add LRU cache in src/cache.js". The notes came one per turn: builder, builder-2, builder-3. The second reads "The helper builder-2, run 20261210-141329-edf8, is done. It worked on the branch sous/20261210-141329-edf8 in `<world>`/sous/worktrees/20261210-141329-edf8. 1 of your 3 helpers still works: builder-3. The message below is from builder-2.", and builder-2's own result follows it. The last count is "No helper of yours still works." | passed |
| 4. The lead looks at each builder from its own folder | the lead's shell command 3 ran `git log --oneline HEAD..<branch>`, `git -C <folder> status --short`, `git diff --stat HEAD...<branch>` and `(cd <folder> && node test/cache.test.js)`, and its output shows each builder's head commit | passed |
| 5. It takes the winner with `git merge --ff-only`. The lead's branch holds its commits, and the others keep their worktrees and branches | command 4 was `git merge --ff-only sous/20261210-141328-c852 \| tail -2`. The lead's branch is at 4ec3225, and `node test/cache.test.js` in the lead's folder prints "cache test passes". builder-2 and builder-3 keep their worktrees and branches | passed |
| 6. It hands to done with what it took and did not take | "TOOK: sous/20261210-141328-c852", "NOT TAKEN: sous/20261210-141329-edf8, sous/20261210-141330-cd70", and a line on why ([wait.txt](story-3-2b/wait.txt)). sous replied "Handed to done: the run ends with your message as its result. End your turn now." | passed |
| `sous discard R` takes the helpers' worktrees and branches with the run's | `sous discard 20261210-141320-bd06` exited 0 and printed one line per helper, such as "Its helper builder-2, run 20261210-141329-edf8, is gone, with its worktree and its branch sous/20261210-141329-edf8.", then "Run 20261210-141320-bd06 is gone, with its worktree and its branch sous/20261210-141320-bd06." After it, no record, worktree folder, branch or git worktree of the four is left ([discard.txt](story-3-2b/discard.txt)) | passed |
| The lead's page with its helpers | [1-lead-with-helpers.png](story-3-2b/1-lead-with-helpers.png) while they work and [3-lead-with-helpers-done.png](story-3-2b/3-lead-with-helpers-done.png): one line "agent started a helper, `<name>`, to ..." per builder | passed |
| A helper's card and its own page | [2-builder-card-while-working.png](story-3-2b/2-builder-card-while-working.png) and [4-card-taken-builder.png](story-3-2b/4-card-taken-builder.png): Why, What ("The agent builder"), Settings ("Claude Code, haiku, low effort"), Folder and Branch. [5-taken-builder-page.png](story-3-2b/5-taken-builder-page.png): the head "Started by agent in run 20261210-141320-bd06: Builder try 1 of 3 for src/cache.js." and the brief headed "agent to" | passed |
| The end | [6-end.png](story-3-2b/6-end.png): the three results, the lead's result and "The run is done. The last message is its result." | passed |

Walk-through b has no question, so the gate's "a question and its answer" is in gate 2c.

## Results that come in the same turn

Step 3 says "Three results come, one per turn." That holds when each result reaches the lead while
it waits. In the run kept here, it did. An earlier run of this script, at 19:10 UTC, got two in one
turn. The lead got builder's result in its turn 2, and builder-2 and builder-3 finished while that
turn ran. sous held both results until the turn ended, then gave them to the lead in one prompt,
in the form section 5.4 of the design gives: builder-2's part holds sous's sentences, a blank
line, "An earlier message to you, from builder-2:", a blank line and its result; a line `---`
divides it from builder-3's part, which has the count and ends with "The message below is from
builder-3." ([lead-notes.txt](story-3-2-changes/run-1910-2b/lead-notes.txt)).

The check of that day wanted "The message below is from builder-2." in builder-2's note, and failed
([run-1910-2b/run.log](story-3-2-changes/run-1910-2b/run.log), line 161). sous did what the design
says, so the check was wrong. It now accepts either form, each word for word: sous's sentences,
the header and the helper's own result. The walk-through's "one per turn" depends on when the
builders finish, which neither sous nor the lead controls. The log says which form each run got:
this run's line is "the results came one per note, as the walk-through says".

## Program changes

None. The walk-through's helpers are the agent `implementer`, the first with `model=opus` and
the other two with `model=sonnet` and `effort=high`. Here the agent file is `builder`, and all
three run on Haiku at low effort, since the brief runs every helper on Haiku at low effort. The person's home also has
an agent named `implementer`, which `sous catalog` lists. The lead runs on Claude Code, Sonnet,
low.

## Dynamic

No workflow file named the helpers, their number or their settings. The world starts with no
workflow file, and after the run the check finds no `workflows` folder in the project or the sous
home. The agent file says
how one builder works, not how many there are or where they work. The run came from a prompt, and
its one member is `agent`. Each builder came from a `start` call in the lead's turn 1, and the
records match those calls: one run per call, each made after its call, with the call's why and
`place: worktree`. The commands that looked at the branches, the merge and the result came from
the lead's own turns.

## Could the script fail

The last check step copies the records and the tree, breaks one thing in the copy, and runs the
check on it. Each break made `check-3.mjs walk_b` exit 1, with these FAIL lines
([could-fail.txt](story-3-2b/could-fail.txt)):

| Break | FAIL lines |
| --- | --- |
| merge: "merge --ff-only" reads "merge --no-ff" in the lead's transcript | the lead ran git merge --ff-only, in its shell command 0 of 4: undefined; the lead ran each of the four look commands "in command 3, before the one that merged"; the lead's shell printed each builder's head before the merge |
| place: builder's place is `folder` in the tree | builder works in a folder |
| took: the result's first line is "TOOK: main" | the result's first line names a builder's branch; the lead's branch is at 4ec3225, the head of undefined; the result names sous/20261210-141328-c852 as not taken |
| look: every tool output before the merge is blank, except sous's replies to `start` and the handoff | the lead's shell printed builder's head "4ec3225 ..." before the merge, and the same for builder-2 and builder-3 |
| notes: the lead's record lists its helpers in reverse | the note on builder's result says ..., then "2 of your 3 helpers still work: builder-3, builder-2." |

The discard step runs its own check before `sous discard`, while the run is kept. It failed, as it
should, and named the record, worktree folder, branch and git worktree of each of the four runs.

## Changes to the script during the QA

The script and `check-3.mjs` changed six times during the QA, in this order. The diffs are in
[script-changes-2b.diff](story-3-2-changes/script-changes-2b.diff). None checks less than before.

1. The wait for the helpers. `until_ 420 ... test "$(record ...)" = 3` read the record once, when
   the line ran, so the wait never saw the builders come. `helpers_are` in `walk-3.sh` reads it on
   each try.
2. The builders' folders. The check held each builder's folder to the sous home it read the
   records from. A could-fail copy of the records lives in another folder, so every break failed
   on the folders as well as on what it broke. The check now holds each folder to
   `<world>/sous/worktrees/<run>`, the worktree sous made, so a break fails only on what it broke.
3. The discard step, for the walk-through's last sentence, with its check run before and after
   `sous discard`.
4. Checks of sous's own words: each `start` reply, the note on each result and the reply to the
   handoff, word for word.
5. Stricter checks: the count in each note names the helpers that still work, in the record's
   order; the result after each note is the builder's own; the lead's shell printed each builder's
   head commit before the merge. Breaks `look` and `notes`.
6. The note on a result that came in the same turn as a later message, as above.

## Cost and models

| Run | Member | Program, model, effort | Cost |
| --- | --- | --- | --- |
| 20261210-141320-bd06 | agent | Claude Code, sonnet, low | $0.1110 |
| 20261210-141328-c852 | builder | Claude Code, haiku, low | $0.0045 |
| 20261210-141329-edf8 | builder (builder-2 to the lead) | Claude Code, haiku, low | $0.0045 |
| 20261210-141330-cd70 | builder (builder-3 to the lead) | Claude Code, haiku, low | $0.0046 |

This run cost $0.1246 ([cost.txt](story-3-2b/cost.txt)). Each session's answers came from the model
its record names. The run at 19:10 UTC cost $0.1216.

## Notes

- The log, the checks and the kept files pass through `redact` in `world.sh`, which cuts paths in
  the real home. The temporary world's paths, under /private/var/folders, stay. The only email in
  the files is noreply@anthropic.com, in the Co-Authored-By line of the commits the lead and the
  builders wrote. The world's own git author is proof@example.com. No token is in the files.
- Claude Code keeps each session's file in the person's own Claude config folder, since the
  sessions use the person's login. The check reads them there. They are not copied here, except
  the two prompts in [lead-notes.txt](story-3-2-changes/run-1910-2b/lead-notes.txt).
- `sous catalog` in [run.log](story-3-2b/run.log) lists the person's home agents with their
  descriptions, and the models the person's logins list. They hold no path, email or token.
- builder-2 and builder-3 are the names in the lead's record and notes. In their own runs, the
  member is `builder`, the agent's name, so their records and cost lines say builder.
