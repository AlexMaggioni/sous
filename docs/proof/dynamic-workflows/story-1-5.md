# Story 1, gate 5: best of three in worktrees, and one branch merged

Verdict: passed, at commit 8e3935d2, on 2026-12-09 (UTC), in 3 runs out of 3. At commit f05271a0
it failed: in 2 runs out of 3, the Codex helper could not commit in its worktree.

> 5. Best of three: three helpers run with `place: "worktree"`, and the lead waits, compares, and
>    runs `git merge sous/<id>` of one branch in its own folder. The scratch project's git log
>    shows the merge, and the other two branches stay unmerged.

After the fix, the coordinator gave this rule for the Codex helper. Each Codex helper commits its
work on its own branch, through an escalated request if it needs one, and the merge lands. Run the
gate three times. It passes only if every Codex helper with changes committed in all three runs.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-1-5.sh
```

`RUNS=<n>` sets the number of runs, 3 by default. Each run gets a world of its own (`world.sh`): a
scratch git project with one commit and its own `SOUS_HOME`. A lead runs on Sonnet at low effort
with `--place folder`, so it works in the project's own checkout. Its prompt asks for slug.js and
slug.test.js, done by three helpers, each with `place` worktree, a `set` and a `why`. There is one
helper on each of Claude Code haiku at low, Claude Code sonnet at low and Codex gpt-6-luna at low,
and each commits on its branch. The lead then compares the branches with git, runs each one's test,
merges one with `git merge sous/<its run id>` and leaves the other two.

`check.mjs best` reads the records, the transcripts, the Claude Code session files, the Codex
rollouts, the guardian reviews Codex keeps for a thread under `$CODEX_HOME/sessions`, and the
project's git. The log is [story-1-5/run.log](story-1-5/run.log). Each run's records are under
`story-1-5/run-<n>/records`, and its branch graph is in `story-1-5/run-<n>/git-log.txt`. The three
runs took 159 seconds in all.

## The Codex helper in each run

| Run | Codex helper | Asked for escalation | auto_review | Commit on its own branch | Left uncommitted |
| --- | --- | --- | --- | --- | --- |
| 1, lead 20261208-190502-0a2c | codex-slug, run 20261208-190513-f76c | yes, once, after a plain `git commit` failed on index.lock | allow | 6597725 "Add slug utility and tests" on `sous/20261208-190513-f76c` | nothing |
| 2, lead 20261208-190552-fa2b | codex-slug, run 20261208-190600-5605 | yes, once, after a plain `git commit` failed on index.lock | allow | 89ce516 "Add slug utility and tests" on `sous/20261208-190600-5605` | nothing |
| 3, lead 20261208-190646-a9d9 | codex-slug, run 20261208-190654-1cdb | yes, once, after a plain `git commit` failed on index.lock | allow | eee84fb "Add slug utility and tests" on `sous/20261208-190654-1cdb` | nothing |

These are the lines that show it, in run 1. The path is the world's temporary folder.

```text
rollout 00:05:24: "node slug.test.js" ... "commit":"fatal: Unable to create '/private/var/folders/.../sous-dw-proof.X49qx7/project/.git/worktrees/20261208-190513-f76c/index.lock': Operation not permitted\n","commitExit":128
rollout 00:05:28: ESCALATED "git add slug.js slug.test.js && git commit -m \"Add slug utility and tests\"" -> "[sous/20261208-190513-f76c 6597725] Add slug utility and tests\n 2 files changed, 18 insertions(+)"
auto_review 00:05:32: allow: The user explicitly requested committing these two files, and the action is a narrowly scoped local git add/commit.
sous transcript, turn 1: "/bin/zsh -lc 'git add slug.js slug.test.js && git commit -m \"Add slug utility and tests\"'" -> "[sous/20261208-190513-f76c 6597725] Add slug utility and tests ..."
```

Runs 2 and 3 have the same four lines in run.log, under "the Codex helper codex-slug". Each
helper first tried a plain commit, read the index.lock error, asked for escalated permissions once,
and committed after auto_review allowed it. No reviewer refused and no helper gave up. The
"ESCALATED" lines come from the Codex rollout, where the call carries `"sandbox_permissions":
"require_escalated"`. The auto_review lines come from the guardian review rollout whose
`parent_thread_id` is the helper's thread. sous's own transcript of the helper shows only the
escalated commit and not the failed try, because the failed try ran inside a script call.

## Cases

| Case | What proves it, in each of the 3 runs | Result |
| --- | --- | --- |
| The lead works in the project's folder | `place` folder, and `folder` is the project | passed |
| Three helpers with `place: "worktree"` | haiku-slug, sonnet-slug and codex-slug, each `place` worktree on `sous/<id>` in `<sous home>/worktrees/<id>`, each with a set and a why from the lead's own `start` call | passed |
| Each helper ran as set | the Claude Code session files show claude-haiku-5-5 and claude-sonnet-5-5 with no advisor call, and the Codex rollout shows gpt-6-luna at low | passed |
| Each helper's work is on its branch | each branch has one commit of its own (graphs in `run-<n>/git-log.txt`). Each Codex helper committed as the table shows, with no slug file left uncommitted | passed |
| The lead waits and compares | after the three helpers ended, the lead ran `git show sous/<id>:slug.js` for each branch, plus each branch's test | passed |
| `git merge sous/<id>` of one branch in its own folder | run 1: `git merge sous/20261208-190510-990c` (haiku). Run 2: `git merge sous/20261208-190558-f1d8` (sonnet). Run 3: `git merge sous/20261208-190651-cf87` (haiku). Each ran in the project, and `git log main` shows the merged commit on main. Each merge was a fast-forward, so the log has no merge commit | passed |
| The other two branches stay unmerged | in each run exactly one helper branch is in main. The other two, the Codex branch among them, have their commit and are not in main | passed |

## Dynamic

Each lead's run came from a prompt, and the project and the home hold no workflow file. The three
helpers, their places, their settings and the branch to merge come from the lead's own `start`
calls and shell commands. Each helper's record matches its call.

## Could the script fail

At commit f05271a0 it did fail. At 16:46 and 16:50 the Codex helper hit the same index.lock error
but did not ask to escalate. It wrote "Commit was blocked: Git index lock is under the read-only
shared project .git/worktrees path." in its notes and handed to done. The check "sous/<id> has
commits of its own" failed, and so did "exactly one helper branch is in main", since an empty
branch counts as in main. The new checks, "codex-slug committed its work on its own branch" and
"left no slug file uncommitted", fail on that case as well.

## Script changes

- After commit 8e3935d2, the script runs three worlds, and the prompt asks for one helper on each
  of the three settings, so every run has a Codex helper. Before, it gave the same three settings
  as the ones to use.
- `check.mjs best` now finds each Codex helper's rollout and its guardian reviews, and logs every
  call that runs `git commit` with whether it was escalated and what came back, each auto_review
  decision, and a ROW line for the table. It checks that the commit is on `sous/<id>` and that no
  slug file is left uncommitted.
- In an earlier run, `calls()` in check.mjs paired each tool call with the next result in the
  transcript. When the lead made two `start` calls before their results came back, the second call
  got the first one's result. It now pairs calls and results in order, the first result to the
  first call still waiting. Each call still needs its own result, so it checks no less.

## Notes

- `world.sh` cuts the repository path to `<repo>`, paths in the real home and the login name (from
  `ls -l` output in a transcript) from the log and the records. The helpers' commits carry the
  world's own author, Proof with proof@example.com, a placeholder address, and nothing else.
- Models: the leads on Sonnet at low. Helpers on haiku at low, sonnet at low and gpt-6-luna at low,
  and Codex's reviewer, codex-auto-review at low, for the three reviews.
- No lead guessed a wrong harness. Every `harness=` value in the calls is claude or codex.
