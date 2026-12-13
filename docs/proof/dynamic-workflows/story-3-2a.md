# Story 3, gate 2a: walk-through a, a council

Verdict: passed in the Claude Code form, at commit cd673c99, on 2026-12-10. The Codex form is still
to run. In it, the walk-through's third helper, p-codex, runs on Codex. The Codex account these
runs use is at its usage limit until 2026-12-28 18:16 UTC.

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
bash docs/proof/dynamic-workflows/story-3-2a.sh
```

The Codex form, once the limit resets:

```sh
LEAD_PROGRAM=codex bash docs/proof/dynamic-workflows/story-3-2a.sh
```

Each run takes about 40 seconds and uses the person's Claude Code login (and Codex's in the Codex
form). The script exits 0 when every check passed, 1 when one failed, and 2 when a usage limit held
a run. Each form keeps its evidence in `story-3-2a/<form>-form/`, and a rerun replaces it.

## How it runs

`world.sh` makes a temporary folder with a scratch git project, a `SOUS_HOME` and a `TMPDIR` of its
own, and the branch's `sous` on `PATH`. The script commits `docs/cache.md` (a price cache to
design) and starts `sous serve --port <free port> --no-open` in the project on the world's sous
home (`walk-3.sh`, `serve_page`). Then the person starts the run:

```sh
sous run --json --set model=sonnet --set effort=low "Hold a council on docs/cache.md: three proposals, then judge. Do these steps in order. ..."
```

The prompt is ticket 7's live walk-through prompt (packages/cli/test/live/walkthroughs.test.ts),
whose four steps make the run repeatable: run `sous catalog`, start p-one, p-two and p-three with
a why each, end the turn to wait, then read the proposals and hand to done with `WINNER: <name>`.
It asks for the model haiku-3 for p-three, and says to call start again with haiku if start
refuses it.

The script waits for the three helpers, takes the page shots with `page-3.mjs` (Chromium through
Playwright, on the server's port), waits for the run to end, runs `sous wait` and `sous status
--tree`, and keeps the records in [records/](story-3-2a/claude-form/records), the proposals in
[proposals/](story-3-2a/claude-form/proposals) and the tree in
[tree.json](story-3-2a/claude-form/tree.json). `check-3.mjs walk_a` then reads the records, the
lead's transcript, the lead's Claude Code session and the tree. It prints each check
([check.txt](story-3-2a/claude-form/check.txt)). The log is
[run.log](story-3-2a/claude-form/run.log). At the end, the script stops the server by its pid and
checks that the port no longer answers. On exit, even after a failed step, it stops the server if
it still runs, stops the worker of any run still going by its pid, and drops the world.

## Cases

The run of 19:13 UTC: the lead is run 20261210-141316-e038, and its helpers are p-one
(20261210-141324-950f), p-two (20261210-141325-c0d0) and p-three (20261210-141327-9990).

| Step of walk-through a | What the run shows | Result |
| --- | --- | --- |
| The person runs `sous run "Hold a council on docs/cache.md. ..."`. The run has one member, `agent`, the lead | `sous run` exited 0 with the run's id. The run is the prompt's one member, `agent`, on Claude Code, sonnet, low | passed |
| 1. The lead runs `sous catalog` | a shell call `sous catalog` at line 2 of the lead's transcript, before its first `start` at line 4 | passed |
| 2 and 3. It starts two helpers, and sous replies | `start` for p-one and p-two in turn 1, each with set `["model=haiku", "effort=low"]`. The reply is, word for word, "Started the helper p-one, run 20261210-141324-950f: a plain session on Claude Code, haiku, low, since no workflow or agent is named p-one. It shares your folder `<world>`/sous/worktrees/20261210-141316-e038. Its result comes to you as a message from p-one. Go on with your work, or end your turn without a handoff to wait for the result." | passed |
| 4. A model the program does not list is refused with the list, no run exists, and the lead calls again | `start` for p-three with `model=haiku-3` got the error "set model=haiku-3: Claude Code has no model haiku-3. It lists: default, opus, fable, sonnet, haiku, ...". The sous home holds 4 runs, the lead and its three helpers. The lead called `start` again in the same turn with `model=haiku`, and the reply names run 20261210-141327-9990 | passed |
| Each helper's program, model, effort, place, parent and why | `sous status --tree --json` lists the lead first, then the three. Each is a plain session on claude, haiku, low, in the lead's folder. Each run's `parent` is `agent` of the lead's run, it was made after the lead's call, and `parent.why` is the call's why, such as "Third proposal; haiku-3 does not exist, so the lightest listed model, haiku." The lead's record lists 3 helpers, one per `start` that worked | passed |
| 5. The lead ends its turn with no handoff, and sous sends no "Continue" | the lead had 4 prompts, and none is a Continue | passed |
| 6 and 7. Each result comes in its own note with the count of helpers that still work | the notes came one per turn, in the order p-one, p-three, p-two. The counts were "2 of your 3 helpers still work: p-two, p-three.", "1 of your 3 helpers still works: p-two." and "No helper of yours still works." Each note reads "The helper p-one, run 20261210-141324-950f, is done.", then the count, then "The message below is from p-one.", and the helper's own result follows it | passed |
| 8. The lead reads the three files and hands to done, and sous replies | the lead read proposals/p-one.md and p-two.md (10 lines each) and p-three.md (9 lines) after their results and before its handoff. It handed to done once, and the reply was "Handed to done: the run ends with your message as its result. End your turn now." The result is "WINNER: p-three" with a line on why ([wait.txt](story-3-2a/claude-form/wait.txt)) | passed |
| The three shared one folder, since each wrote a file of its own | each helper's folder is the lead's, and each wrote its own proposals/`<name>`.md there | passed |
| The lead's page with its helpers | [1-lead-with-helpers.png](story-3-2a/claude-form/1-lead-with-helpers.png) while they work and [3-lead-with-helpers-done.png](story-3-2a/claude-form/3-lead-with-helpers-done.png) at the end: one line "agent started a helper, `<name>`, to ..." per helper | passed |
| A helper's card and its own page | [2-helper-card-while-working.png](story-3-2a/claude-form/2-helper-card-while-working.png) and [4-card-p-three.png](story-3-2a/claude-form/4-card-p-three.png): Why, What ("A plain session"), Settings ("Claude Code, haiku, low effort") and Folder. [5-helper-page-p-three.png](story-3-2a/claude-form/5-helper-page-p-three.png): the head "Started by agent in run 20261210-141316-e038: Third proposal; ..." and the brief headed "agent to" | passed |
| The end | [6-end.png](story-3-2a/claude-form/6-end.png): the result "WINNER: p-three" and "The run is done. The last message is its result." | passed |

Walk-through a has no question, so the gate's "a question and its answer" is in gate 2c.

## Program changes

The walk-through's helpers are p-opus (Opus, high), p-sonnet (Sonnet) and p-codex (Codex, gpt-5
refused, then gpt-6). The brief runs every helper on Haiku at low effort, and a Codex helper on the
lightest Codex model `sous catalog` lists, gpt-6-luna at low effort.

- p-one and p-two are plain sessions on Claude Code, Haiku, low, in both forms.
- The third helper changes program while Codex is out. In the Claude Code form it is p-three on
  Claude Code, Haiku, low, after the person asks for haiku-3, which Claude Code does not list. In the
  Codex form it is p-codex on Codex, gpt-6-luna, low, after the person asks for gpt-5. That form
  is still to run.
- The lead runs on Claude Code, Sonnet, low, in both forms. The walk-through doesn't name the
  lead's program.

## Dynamic

No workflow file named the helpers, their number or their settings. The world starts with no
workflow file, and after the run the check finds no `workflows` folder in the project or the sous
home. The run came from a
prompt, and its one member is `agent`. The person's prompt names the helpers and their settings, as
a person would. Each helper came from a `start` call in the lead's turn 1, and the records match
those calls: one run per `start` that worked, each made after its call, with the call's name and
why. The refused call left no run, and the lead's second call for p-three came from its own turn.
The prompt named haiku as the model to fall back to, so the lead did not choose that model itself.

## Could the script fail

The last step copies the records and the tree, breaks one thing in the copy, and runs the check on
it. Each break made `check-3.mjs walk_a` exit 1, with these FAIL lines
([could-fail.txt](story-3-2a/claude-form/could-fail.txt)):

| Break | FAIL line |
| --- | --- |
| catalog: "sous catalog" reads "sous status" everywhere in the lead's transcript | the lead ran sous catalog in its shell (transcript line 0) before its first start |
| refusal: the refusal says "took the model" in place of "has no model" | start refused model=haiku-3 with Claude Code's list, which names haiku |
| model: p-one runs on opus in the tree | p-one runs ... "model":"opus" ...; the walk-through wants ... "model":"haiku" ..., and start's reply for p-one |
| continue: the lead's turn 2 prompt is "Continue, or hand off when you are done." | the lead had 4 prompts, and sous sent it no "Continue" while it waited for its helpers, but did in turn(s) 2 |
| reply: p-one's start reply says "It works in the folder" | start's reply for p-one is "Started the helper p-one, ..." |
| handoff: the reply to the handoff is "Handed to done." | the lead handed to done once, and sous replied "Handed to done: the run ends with your message as its result. End your turn now." |
| order: the lead's record lists its helpers in reverse | the note on p-one's result says ..., then "2 of your 3 helpers still work: p-three, p-two." |
| result: p-two's message to the lead is "A result p-two never sent." | p-two's result follows its note |
| read: every tool output between the lead's last prompt and its handoff is blank | the lead read proposals/p-one.md, all 10 lines, ... (and p-two, p-three) |

## Changes to the script during the QA

The script and `check-3.mjs` changed five times during the QA, in this order. The diffs are in
[script-changes-2a.diff](story-3-2-changes/script-changes-2a.diff). None checks less than before.

1. The wait for the helpers. `until_ 420 ... test "$(record ...)" = 3` read the record once, when
   the line ran, so the wait never saw the helpers come. `helpers_are` in `walk-3.sh` reads it on
   each try.
2. A check for step 5: sous sends no "Continue" while the lead waits, with the break `continue`.
3. Checks of sous's own words: each `start` reply, the note on each result and the reply to the
   handoff, word for word, with the breaks `reply` and `handoff`.
4. Stricter checks of the notes: the count in each note names the helpers that still work, in the
   record's order; the result after each note is the helper's own; the lead read each proposal
   whole, after its result and before the handoff. Breaks `order`, `result` and `read`.
5. The note on a result may come as "An earlier message to you, from `<name>`:" when a later
   message reaches the lead in the same turn, as section 5.4 of the design says. Gate 2b's run at
   19:10 UTC got that form (see [story-3-2b.md](story-3-2b.md)). The check accepts it only with
   sous's sentences, the header and the helper's own result, word for word. The same change fixed
   the break `result`, which had put in a text that is part of the real result, so the check still
   passed on it. It now puts in a text p-two never sent.

## Cost and models

| Run | Member | Program, model, effort | Cost |
| --- | --- | --- | --- |
| 20261210-141316-e038 | agent | Claude Code, sonnet, low | $0.1076 |
| 20261210-141324-950f | p-one | Claude Code, haiku, low | $0.0048 |
| 20261210-141325-c0d0 | p-two | Claude Code, haiku, low | $0.0057 |
| 20261210-141327-9990 | p-three | Claude Code, haiku, low | $0.0048 |

This run cost $0.1229 ([cost.txt](story-3-2a/claude-form/cost.txt)). Each session's answers came
from the model its record names (the check's "its N answers" lines).

## Notes

- The log, the checks and the kept files pass through `redact` in `world.sh`, which cuts paths in
  the real home. The temporary world's paths, under /private/var/folders, stay. No email or token
  is in the files.
- Claude Code keeps each session's file in the person's own Claude config folder, since the
  sessions use the person's login. The check reads them there. They are not copied here.
- The lead's `sous catalog` output in its transcript lists the person's home agents with their
  descriptions. They hold no path, email or token.
