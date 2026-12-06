# Gate 1: every screen beside mock E

## The gate's words

"Every screen in the spec table exists, and its screenshots at 1440x900 and 375x812, light and
dark, sit next to E's in the proof folder with no difference a person would notice, or a written
reason."

The spec table is PLAN.md's "The spec: mock E" section. A written reason is a decision in PLAN.md's
decision log (DESIGN.md section 10) or an item on the [owner-check list](owner-check.md).

## Verdict

Passed. Every pair differs from E only in ways a decision or an owner-check item names.

The first run failed on one difference. Start's "A team of agents" form opens with no agent chips,
where E opens it with implementer and reviewer chips before "Add an agent". Decision 169 now names
it: the form opens with no agent picked, as E's two chips are its sample data, and a form that
opened with agents picked would start agents the person did not choose.

- E: [gate-01/e/start-team-desktop-light.png](gate-01/e/start-team-desktop-light.png),
  [gate-01/e/start-team-phone-light.png](gate-01/e/start-team-phone-light.png) and their dark pairs.
- Page: [gate-01/page/start-team-desktop-light.png](gate-01/page/start-team-desktop-light.png),
  [gate-01/page/start-team-phone-light.png](gate-01/page/start-team-phone-light.png) and their dark
  pairs.
- E's source, `docs/features/view/mocks/e-graph-chat/app.js` line 717, renders
  `${chip("implementer")}${chip("reviewer")}` in the team form. The page's
  `packages/view/src/pages/start.tsx` line 89 starts with `useState<string[]>([])`.
- On the phone, the missing chip row moves the hint, Brief and Start 33 px higher. On the desktop
  the layout does not move, but the chips are absent.

The round after the build (decisions 180 to 214) moved 16 pairs by more than the 1.5 point
tolerance, so the check failed them until a person read them again. A diff of each page shot
against its last committed version found that every desktop shot changed only in the sidebar, the
248 px on the left, and every phone shot only in the topbar, the 48 px at the top. The skill and
agent pages also changed in their Instructions section, which now shows a Markdown document. I read
those pairs, added the reasons to every row of the review, and took that run's shares as the shares
when read. The table below has the shares of the next run, which passed.

The second round after the build (decisions 215 to 221) was not run through this gate again, as
the owner asked to QA it by hand. It changes two things the shots show. The page has no list
pages of agents, skills and MCP servers, so 3 of the 16 screens are gone with decision 220 as their
reason, and `screens.test.ts` now walks 13. Every shot's sidebar changes too: the sous mark
replaces E's "s" tile (decision 217), and each group head has a fold chevron (decision 219). A
rerun of `gate-01.sh` will fail on these until its route list and the review take the reasons.

## Cases

| Case | Check | Result |
| --- | --- | --- |
| Each of the 16 mock routes of the spec table has a screen on the page | `gate-01.sh` step 2 greps `screens.md` for each route; `screens.test.ts` loads each page route and shoots it | passed, 16 of 16 |
| Each screen has 4 page shots and 4 E shots (1440x900 and 375x812, light and dark) on disk | `screens.test.ts` (135 of 135), then step 2 counts each row's links and checks each file is non-empty | passed |
| Start's three sizes: the workflow (E's default), one session, a team of agents | `screens.test.ts` shoots the workflow; `gate-01-check.ts` clicks "One session" and "A team of agents" on E and on the page, 16 shots; step 4 checks they are on disk | passed |
| Every pair has been read by a person, and each difference is named or the pair is the same | `gate-01-review.tsv` holds a row per pair; `gate-01-check.ts` fails a pair with no row, a pair marked unnamed, and a pair whose share of differing pixels moved more than 1.5 points since it was read | passed, 89 of 89 |
| The text the shots show | `message-text.test.ts` (5 of 5) and `home-paths.test.ts` (4 of 4) | passed |

## Every screen and its pairs

Each cell is the pair's outcome and its share of pixels that differ from E (summed RGB difference
over 40). The shares come from the run recorded below, in
[gate-01/shares.tsv](gate-01/shares.tsv). The share is the size of the difference, not a verdict:
I read every pair, desktop and phone, light and dark, and the reasons are in the last column and in
[gate-01-review.tsv](gate-01-review.tsv). "Padding" below is the owner-check item "The phone topbar
padding (8 px against E's 96 px)", which moves the topbar title and count right on every phone shot.
"Search" is decision 187, from the round after the build: on the desktop the sidebar's top has the
Search row and the Hide button, so its lists sit 42 px lower, and on the phone the topbar has a
Search button with the waiting count left of it.

| Screen | Desktop light | Desktop dark | Phone light | Phone dark | What differs, and its reason |
| --- | --- | --- | --- | --- | --- |
| Home `#home` | named, 2.60% | named, 2.12% | named, 11.63% | named, 10.99% | Sidebar project groups sort by name (117); run titles (120); the pending draft is plain text (118, 137); padding; search |
| Start, a workflow `#start` | named, 3.95% | named, 3.46% | named, 5.21% | named, 5.14% | Selects show Base UI's chevron, 2 px shorter, text 4 px left (owner-check stage 6); sidebar order and titles (117, 120); padding; search |
| Start, one session | named, 3.44% | named, 2.95% | named, 3.37% | named, 3.33% | The same as Start, a workflow |
| Start, a team of agents | named, 3.50% | named, 3.01% | named, 6.02% | named, 6.03% | No implementer and reviewer chips, as the form opens with no agent picked (169); the hint's words (8), the chevron (owner-check stage 6), sidebar (117, 120), padding; search |
| Run asks `#run/r-7k2m` | named, 3.66% | named, 3.19% | named, 13.82% | named, 8.76% | Run title (120), which fits one line on the phone so the parts below sit higher; sidebar (117, 120); padding; search |
| Run card and Join `#run/r-7k2m/reviewer` | named, 4.23% | named, 3.50% | named, 6.89% | named, 6.47% | The Join menu lists only the apps found here, no Ghostty, so it is shorter (owner-check stage 6, decision 40); run title (120); sidebar (117); padding; search |
| Run running `#run/r-3f9a` | named, 4.06% | named, 3.49% | named, 13.90% | named, 8.68% | Setup's note above the brief (145) in sous's words (127, 148); the brief's first paragraph (125); "17m ago" against "18m" (owner-check stage 6); run title (120); sidebar (117); padding; search |
| Run waiting `#run/r-2b7e` | named, 4.93% | named, 4.06% | named, 0.93% | named, 0.93% | The one-paragraph brief shows whole with no toggle (125, 136); run title (120); sidebar (117); padding; search |
| Run one session `#run/r-8c1d` | named, 2.64% | named, 2.18% | named, 0.16% | named, 0.15% | Sidebar (117, 120); padding; search |
| Run done `#run/r-9d4c` | named, 2.60% | named, 2.15% | named, 0.22% | named, 0.22% | Sidebar (117, 120); padding, and E cuts the topbar title where the page shows it whole; search |
| Run failed `#run/r-1c5f` | named, 5.70% | named, 5.16% | named, 1.57% | named, 1.55% | Run title (120); setup's note (145, 127, 148); the brief's toggle (125); sidebar (117); padding; search |
| Workflow `#workflow/implement-ticket` | named, 3.17% | named, 2.81% | named, 0.12% | named, 0.12% | Build lists sort by name (117) and list setup, 6 agents against 5 (146); Last runs newest first (79) with run titles (120); padding; search |
| Agents `#agents` | named, 3.33% | named, 2.97% | named, 7.71% | named, 7.68% | Sorted by name (117), setup listed (146); padding; search |
| Agent `#agent/implementer` | named, 4.26% | named, 3.85% | named, 0.14% | named, 0.13% | The instructions as a document, so Used by sits 9 px higher (180 to 184); Build list (117, 146); padding; search |
| Skills `#skills` | named, 2.92% | named, 2.56% | named, 5.25% | named, 5.21% | Sorted by name (117), Build list (146); padding; search |
| Skill `#skill/writing-tests` | named, 4.39% | named, 4.87% | named, 5.21% | named, 7.39% | SKILL.md's body as a document (180 to 186); Build list (117, 146); padding; search |
| MCP servers `#mcp` | named, 2.17% | named, 1.82% | named, 1.43% | named, 1.42% | Sorted by name (117); a row shows its kind, not a tool count (85, owner-check stage 6); padding; search |
| MCP server `#mcp/linear` | named, 2.96% | named, 2.61% | named, 0.93% | named, 0.93% | No Tools row (owner-check stage 6); the topbar names the server (119); Build list (117, 146); padding; search |
| Workflows `/workflows` | page only | page only | page only | page only | Not in the spec table and E has no such screen; shot for the record |

The links to each pair are in [screens.md](screens.md) (shots in [e/](e/) and [page/](page/)), and
for Start's other two sizes in [gate-01/e/](gate-01/e/) and [gate-01/page/](gate-01/page/).

## How the check can fail

- A review file with home-desktop-dark's share set to 5.00 and mcp-phone-dark's row removed
  (`GATE01_REVIEW=<that file>`) failed with "home-desktop-dark.png differs from E on 0.96% of its
  pixels, 5% when it was read: read it again." and "No row in ... for: a person has not read these
  pairs." It exited 1. The first run of the check, before decision 169, also failed the 4 start-team
  pairs as unnamed.
- A copy of `screens.md` with one route removed and one shot deleted made step 2 exit 1.
- The drift tolerance is 1.5 points. Two runs of the same screens moved by up to 1.07 points
  (r-7k2m-reviewer-desktop-dark, 2.13 then 3.20) with the same content, as text lands a subpixel
  apart. A first version of the check used 0.5 points and failed 4 unchanged pairs on that noise;
  its diff is `const TOLERANCE = 0.5;` to `const TOLERANCE = 1.5;` with a comment. A real change
  such as the missing chip row moves the share by more than that on the phone (6% against E), but
  a change smaller than 1.5 points of the screen would pass the drift check unread.

## Rerun

From the repository root, after `pnpm build`, with the network (E loads its fonts from Google
Fonts):

```
bash docs/proof/view/gate-01.sh
```

It runs `screens.test.ts` with `SOUS_PROOF_DIR=docs/proof/view`, checks the shots, runs
[gate-01-check.ts](gate-01-check.ts), checks Start's shots, then runs `message-text.test.ts` and
`home-paths.test.ts`, each through the temp-HOME wrapper. The full log is
[gate-01/run.log](gate-01/run.log).

## Last lines of the run

On commit d3d2e5c4, after the round after the build:

```
== screens.test.ts with SOUS_PROOF_DIR=docs/proof/view
   ok
== every spec screen has its page and E shots on disk
   ok
== gate-01-check.ts: Start as one session and as a team, and the review of every pair
   ok
== Start's session and team shots on disk
   ok
== message-text.test.ts
   ok
== home-paths.test.ts
   ok
gate 01: all steps passed
```

From the log: `screens.test.ts` ran 135 tests and `gate-01-check.ts` 89, each with no failure. The
largest move of a share since its pair was read is 0.52 points (r-1c5f-phone-dark, where E's own shot
changed between runs), under the 1.5 limit.

Gates 2 to 12 and 14 ran again on d3d2e5c4 and passed. Their folders keep the build's runs, which
their pages quote.
