# Gate 8: the avatar line

## The gate's words

> An agent file's avatar line sets the avatar everywhere. A missing line gives a stable pick from
> the name. `sous check` names a bad line.

"Everywhere" is decision 106's places: the agent page, its sidebar row, its graph node and its
thread message, at first and after a reload. The extra check also covers the other places the page
draws an agent: the agents list, a skill's Used by chip, the home's needs card, a "to" chip, the
box's recipient chip, the @ list and the member card.

## Verdict

Passed.

## How to rerun

From the repository root, after `pnpm build`:

```
bash docs/proof/view/gate-08.sh
```

The script runs each test below through the package's temp-HOME wrapper, then
`docs/proof/view/gate-08-check.ts`, which starts its own `sous serve` on port 0 on a temporary
HOME and opens it in Chromium at 1440x900. It writes its output to `gate-08/run.log` and exits
non-zero when a check fails.

## Cases

| Case | Proved by | Result |
| --- | --- | --- |
| A Claude file's line `avatar: { shape, color }` is read and stored on the run | cli `agent-avatar.test.ts` "a Claude file's avatar line lands on run.json and on the run's member and avatars" | passed |
| A Codex file's line `avatar = { shape = "x", color = "y" }` is read and stored on the run | cli `agent-avatar.test.ts` "a Codex file's avatar line lands on run.json..." | passed |
| A whole line sets the avatar in every place the page draws the agent, also after a reload | `gate-08-check.ts` "reviewer's whole avatar line shows the same lavender hex everywhere...": reviewer's line is a lavender hex, its pick a teal drop, and all 11 places draw the lavender hex | passed |
| A half-bad line (good shape, bad color) shows the same on the agent page, its sidebar row, its graph node and its thread message | build-pages "an avatar line sets the avatar everywhere the agent shows..." `painterScreens`, light and dark; cli `agent-avatar.test.ts` "a half-bad line shows its good shape..." | passed |
| A missing line gives the pick from the name on the agent page, its sidebar row and its graph node, the same after a reload | build-pages `sketcherScreens`, light and dark | passed |
| The pick is stable: the same name always gives the same avatar, E's | cli `avatar.test.ts` (a table of names against E's `pickAvatar`, and two calls give the same); view `avatar.test.tsx` (each of E's agents draws E's svg) | passed |
| A missing key is picked, and a run from before the line picks from the name | cli `avatar-line.test.ts` "a missing key is picked..."; `agent-avatar.test.ts` "a run.json agent with no avatar field shows the pick..." | passed |
| `sous check` names a bad color, exit 1 | build-pages (`sous check painter`); cli `agent-avatar.test.ts` (by agent name and through a workflow) | passed |
| `sous check` names a bad shape, a line with both keys bad, and a Codex file's bad color, exit 1 | `gate-08-check.ts` "sous check names a bad shape...": etcher, carver, gilder | passed |
| `sous check` names a line that is no object | cli `agent-avatar.test.ts` (writer's `avatar = "red"`: "avatar must be { shape, color }.") | passed |
| `sous check` says a good file is fine, exit 0 | cli `agent-avatar.test.ts`; `gate-08-check.ts` (inker) | passed |
| A bad line does not refuse `sous run` | cli `agent-avatar.test.ts` "sous check of a workflow names a member's bad avatar line, and sous run still starts it" | passed |

What `sous check` printed in the check, with the temporary folder cut:

```
$ sous check etcher
.../project/.claude/agents/etcher.md has a problem:
- .../project/.claude/agents/etcher.md: avatar shape "star" is not one of circle, square, hex, blob, drop.
exit 1
$ sous check carver
.../project/.claude/agents/carver.md has a problem:
- .../project/.claude/agents/carver.md: avatar shape "star" is not one of circle, square, hex, blob, drop. avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.
exit 1
$ sous check gilder
.../project/.codex/agents/gilder.toml has a problem:
- .../project/.codex/agents/gilder.toml: avatar color "gold" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.
exit 1
$ sous check inker
.../project/.claude/agents/inker.md is fine.
exit 0
```

The places the check read reviewer's avatar, each `var(--av-lavender)` with the hex path: the agent
page's head, the Build sidebar's row, the agents list's row, the skill page's Used by chip, the
home's needs card, the run's graph node, the thread's message from reviewer, a "to" chip naming
reviewer, the box's recipient chip, the @ list's reviewer, and the member card.

## Output of the last run

```
== cli: avatar, avatar line, agent avatar, and the build pages browser story: passed      (20 tests, 0 failed)
== view: avatar: passed      (16 tests)
✔ reviewer's whole avatar line shows the same lavender hex everywhere the page draws reviewer, also after a reload
✔ sous check names a bad shape, a line with both keys bad and a Codex file's bad color, and says a good file is fine (892.9235ms)
ℹ pass 2
ℹ fail 0
== gate-08-check: a whole line in every place reviewer shows, and sous check on bad lines: passed
gate 8: passed
```

The whole output is in `gate-08/run.log`.

## Screenshots

- [Agent reviewer and its sidebar row](gate-08/agent-page.png)
- [Home, with reviewer on the needs card](gate-08/home.png)
- [Run r-7k2m: graph node, thread, to chips and the box](gate-08/run-r-7k2m.png)
- [The @ list on r-3f9a](gate-08/mention-list.png)
- [reviewer's member card](gate-08/member-card.png)

## Outside the gate

`sous check carver` prints "has a problem:" and one line holding both problems, where a reader
might expect two lines. Both values are named, so the gate holds.
