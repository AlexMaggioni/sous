# The new sous page: goal, plan and process

This describes sous before the step model. `docs/features/steps/DESIGN.md` describes sous now.

This file is the brief for building the page `sous serve` opens. It holds what the owner decided,
the libraries, the process to follow, the stages and the gates that say the work is done. Read it
before each stage. When the code and this file disagree, check the code, then fix this file.

## Goal

Replace the server-rendered page in `packages/cli` with a React page that looks and works like
mock E (`docs/features/view/mocks/e-graph-chat/`). E is the spec. It is done when every gate at
the end of this file holds, `pnpm test` passes, and a pull request is open with CI green. Nobody
merges it but the owner.

## What the owner decided

These come from the owner's reviews of the mocks, on 2026-12-04 and 2026-12-05. Do not reopen them.

- The UI stays simple. No timeline, no plan (steps) view, no cost or token numbers, no transcript
  page, no diff. The run page shows the branch name only.
- Two modes in one sidebar, with a switch. Run has home, the runs and Start. Build has workflows,
  agents, skills and MCP servers.
- The team graph is the base of a run page. The thread is a chat pane beside it that folds to a
  thin rail. When it is folded, a strip on the graph still shows what needs the person.
- Each agent has an avatar, a shape and a muted color, never copper. A line in the agent file sets
  it. The same avatar shows on the graph, in the thread, in the box and in the sidebar.
- In the thread, the sender's avatar and name sit on the left with "to" chips. The person's own
  messages sit on the right. A gate command is one line under its message. A failed handoff is one
  compact gray row.
- @ in the box names one member, several, or @everyone.
- When a member asks the person, the box becomes the answer box.
- Hovering a message lights its arrow on the graph. Clicking an arrow shows only that route's
  messages. Clicking a member shows only its messages and opens its card.
- A member's card has Message and a Join split button. Join opens the member's session with
  paradev, Terminal, Ghostty or iTerm, and "Copy command" is always there.
- A panel that opens on a click never scrolls or moves the page.
- The Run sidebar groups runs by project or by status, with a switch.
- Home lists what needs the person first.
- Creating and editing agents, skills, MCP servers and workflows show as disabled hints. They come
  later.
- It works at 1440 and at 375 wide, in light and dark.

The owner tried the built page on 2026-12-06 and asked for four more things, built with no mock:

- A skill's page shows SKILL.md's body as rendered Markdown, and only SKILL.md, not the skill
  folder's other files. An agent's instructions render the same way. A workflow's source stays
  raw.
- On a desktop, the sidebar hides fully and comes back, with a button at each end and Cmd+B. The
  browser keeps the choice. A phone keeps its drawer.
- Cmd+K opens a search of runs, workflows, agents, skills and MCP servers by name, title, project
  and description, and a Search row in the sidebar opens it too.
- Motion and smoothness, after Emil Kowalski's skills (github.com/emilkowalski/skills). Short
  transitions where they show what changed, and pages that no longer pop in while their data
  loads. The owner left the motion's details to the build.

## The spec: mock E

Open `docs/features/view/mocks/e-graph-chat/index.html` from file://. The dashed box in a corner
lists every screen and switches light and dark. These are the screens to build, with the mock
route for each:

| Screen | Mock route |
|---|---|
| Home | `#home` |
| Start a run (one session, a team of agents, a workflow) | `#start` |
| Run, a member asks a question | `#run/r-7k2m` |
| Run, a member's card with the Join menu | `#run/r-7k2m/reviewer` |
| Run, running | `#run/r-3f9a` |
| Run, waiting for approval | `#run/r-2b7e` |
| Run, one session | `#run/r-8c1d` |
| Run, done | `#run/r-9d4c` |
| Run, failed | `#run/r-1c5f` |
| Workflow | `#workflow/implement-ticket` |
| Agents, and one agent | `#agents`, `#agent/implementer` |
| Skills, and one skill | `#skills`, `#skill/writing-tests` |
| MCP servers, and one server | `#mcp`, `#mcp/linear` |

The mock's sample data is `mocks/shared/data.js` plus `e-graph-chat/data-extra.js`. Its colors
are `mocks/shared/tokens.css`. Its styles are `e-graph-chat/style.css`. Its behavior is
`e-graph-chat/app.js`.

To screenshot a mock screen or a page, run Playwright's Chromium headless at 1440x900 and 375x812,
with `colorScheme` light and dark.

## UI rules

- Flat and neutral. Copper means only "needs you". Blue means running, red means failed. The
  primary button is ink.
- Font weights 400 and 500 only. Titles are Newsreader 24/500. Body is IBM Plex Sans, code IBM
  Plex Mono.
- One standout per page. On a run and a workflow it is the graph. Nothing else glows.
- Motion only shows what changed: a popup grows from its trigger, a sheet slides in, a fold opens,
  the sidebar slides away, a button gives under a press, and a message that arrives fades in. It is
  CSS on the tokens' curves (`--ease-out`, `--ease-in-out`, `--ease-drawer`), moves only transform,
  opacity, a fold's height, and the sidebar's column with the page tops beside it, and stays under
  300 ms. Nothing eases in, and nothing grows from scale 0. Nothing moves on a page load, a page
  change, a hover or the search palette. Reduced motion keeps the fades and drops the movement, and
  stops the running spinner and the typing dots.
- Avatars come from a small muted palette. A pick from the name uses E's seven colors: sage,
  lavender, teal, rose, olive, sand and slate. Stone is for setup, and an avatar line accepts all
  eight. The shapes are blob, hex, square, drop and circle. An agent with no avatar line gets a
  shape and color picked from its name, so it stays the same on every load.
- Copy is plain: sentence case, no emojis, no em dashes, the words of `rules/unslop.md`.
- Every action works from the keyboard, and focus is always visible.

## Libraries

Name the library for each part in every ticket, so no builder writes its own menu, sheet or
toast. Pin exact versions, as `packages/cli` does. Check each package's page for its current name
and whether it is maintained before adding it.

| Part | Library | Why |
|---|---|---|
| The page | React, Vite, `@vitejs/plugin-react` | The libraries below are React. The old view at `a3294b40^` used the same. |
| Routes and data | `@tanstack/react-router`, `@tanstack/react-query` | The old view's shell used them. Keep them if the shell comes back whole. |
| Menus, popovers, tabs, toggle groups, tooltips, dialogs | Base UI | Behavior only: keyboard, focus, accessibility. The styles are E's. |
| The team graph | `@xyflow/react` (React Flow) | Nodes are our cards, edges our arrows. Clicks, hover and focus come with it. The graph sits at zoom 1 in a canvas that scrolls, with no fit-to-view, dragging or wheel zoom. |
| Graph layout | none, a port of E's `graph()` | Places members top to bottom in workflow order, and routes back edges and skips as E does. ELK was tried first and could not place E's lanes (decision log). |
| The @ list in the box | `cmdk` | Arrow keys, Enter and filtering in the list. |
| Member card and sidebar on a phone | Base UI Drawer | A sheet that swipes to close. vaul is unmaintained and adds a `<style>` tag. |
| Toasts ("Command copied", "Sent to everyone") | Base UI Toast | Stacking and timing, with no `<style>` tag as sonner adds. |
| Message bodies and agent instructions | `react-markdown`, `remark-gfm` | Members write markdown. |
| Fonts | `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, `@fontsource-variable/newsreader` | The page's security policy allows only its own origin, so fonts ship with the page. |
| Tests | `vitest`, `@testing-library/react`, `@testing-library/dom`, `jsdom`, the `playwright` library under node:test, `@axe-core/playwright` | Unit tests, browser stories and accessibility checks. The stories run in cli's node:test, not `@playwright/test`. |

Not used: Tailwind (E's plain CSS is already proven at both widths and in both themes), shadcn
(we would restyle its default look away), NumberFlow (no numbers to animate), Magic UI,
Aceternity, RareUI and 21st.dev (one standout per page), an icon library (port E's inline icons).

The page's security policy is `default-src 'self'; style-src 'self'; script-src 'self'; img-src
'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
(`packages/cli/src/serve.ts`). React's style props are allowed. A library that adds a `<style>`
tag at runtime is blocked, so import its CSS as a file. Base UI adds such tags for ScrollArea and
Select unless the app sits in its `CSPProvider` with `disableStyleElements`.

### The graph: test ELK first

The first graph ticket lays out E's sample teams with ELK and compares the screenshots with E's.
E puts back edges in their own lanes on the left, forward skips on the right, helpers and the
person in a column on the right, and a forward and back pair side by side. If ELK cannot get
close, port E's own layout function (`graph()` in `e-graph-chat/app.js`, a pure function from a
team to positions) and keep React Flow for drawing and clicks. Write the result in the decision
log below. Stage 4 ported `graph()`; the log says why.

## How the code fits

- A new package `packages/view` holds the page. `packages/cli` serves its built files and a JSON
  API. Before PR #9 it worked this way: `packages/cli/scripts/pack.mjs` copied `view/dist` into
  `packages/cli/view`, and the cli package's `files` listed `view`. Bring that back.
- The architecture test (`test/architecture.test.mjs`) needs a `view` row and a cli row that may
  import `view`. Change the tables in a commit of their own, before the code that needs them.
  Before PR #9, the cli row was `{ ours: ["engine", "view"] }`, and the view package exported its
  API contract types from `src/api/contract.ts`.
- From the old view at `a3294b40^:packages/view`, keep what `docs/features/teams/DESIGN.md`
  planned to keep (the shell and the parts) and still fits. Write the pages new from E, since the
  run data changed with the teams switch. The old graph code drew the old steps model and does
  not carry over.
- The server keeps its POST actions (`tell`, `approve`, `stop`, `resume` in `serve.ts`) and adds
  GET routes for JSON, a start action, and live updates. The old server had live updates in
  `a3294b40^:packages/cli/src/serve/live.ts`. Check whether it fits.
- Browser stories live in `packages/cli/test`, since cli serves the page and owns the run store.
  They run on a fixture home whose runs match E's sample runs, so each screenshot compares with
  the same mock screen. Fixture builders go in `packages/cli/test/helpers/`.
- CI does not install a browser today (`.github/workflows/ci.yml` and `release.yml`). Add a step
  that installs Chromium for Playwright before `pnpm test`.

## Backend work the page needs

- **Avatar line.** `packages/cli/src/agents.ts` reads `avatar: { shape, color }` from an agent
  file's front matter. A missing or bad line falls back to the pick from the name, and
  `sous check` names a bad line.
- **Skills line, shown only.** The agent page shows the `skills:` line of an agent file. Making a
  session load only those skills is a separate change, not part of this goal.
- **Several members.** `sous tell <run> [member]` reaches one member. A message to several members
  or to everyone sends one tell per member, and the thread shows it once, with all its "to" chips.
- **Projects.** A run's project is the repository it works in. The data contract names it, so the
  sidebar can group by it.
- **Start.** The page starts the three sizes of run, as `sous run` does: one session from a
  prompt, a team from agent names in order, and a saved workflow with its inputs.
- **Join.** `sous join <run> <member>` opens a member's session and the run goes on when the person
  leaves. Every "Open with" choice runs that same command, so sous keeps its join rules:
  - paradev: `paradev worktrees open --path <worktree>` gives the workspace, then
    `paradev terminals create --workspace <id> --local --command "sous join <run> <member>"`.
    Check the commands with `--help` first (`~/.paradev/bin/paradev`, v2.0.12 on 2026-12-05).
  - Terminal, iTerm and Ghostty: open the app on that command. List only the apps found on the
    machine.
  - "Copy command" copies `sous join <run> <member>`, always.

## Process

### For any new screen, now and later

1. Mock first, in `docs/features/view/mocks/`, as static HTML on the shared data and tokens. The
   owner picks or adjusts. No code before that.
2. The picked mock is the spec. Take its screenshots at 1440 and 375, light and dark.
3. Build with the library table above. Name the library in the ticket.
4. Screenshot the real page on the fixture home at the same sizes, and compare side by side with
   the mock. Fix every difference that a person would notice, or write down why it differs.
5. Run the axe check and a keyboard pass.

### For this build

- Each stage: the build-planner agent turns the stage into tickets. Each ticket gets an
  implementer (tests first, locked once they fail for the right reason) and a reviewer. They
  loop until no blocker is left. Warnings and nits never start another round. After three
  rounds, the lead decides.
- When a stage's tickets are in, one review of the whole stage's change, then `pnpm test`, then a
  commit. Never weaken a test. No limit on how many agents run at once. A test that fails under
  load runs again alone before it counts as a failure.
- The verifier proves each gate with a script that reruns with no agent, and records its
  evidence in `docs/proof/view/`.
- The lead does the QA that would need the owner: the page through a browser, Join through the
  apps. Opening a real app happens once, at the end, and gets closed after.
- When E cannot be built as drawn, or the data does not exist, pick the simplest choice that keeps
  E's look, write it in the decision log, and go on. The owner reads the log at the end.
- Tests follow `AGENTS.md`: deterministic, no credentials, on a temporary HOME. The one live
  story runs on Haiku at low effort, with a small budget.

## Stages

0. **Branch.** Start branch `view-page` from `view-mocks`, so the mocks and this file come along.
   Commit this file.
1. **Design.** Write `docs/features/view/DESIGN.md`: the JSON contract (home, run, workflow,
   agents, skills, MCP servers, live events, start), the routes, the components and the files,
   and what comes back from `a3294b40^`. The fact-checker tests it against the code, and the
   gate-checker reads it cold. Fix what they find.
2. **Skeleton.** The architecture test change, alone. Then `packages/view` with Vite, React,
   fonts, E's tokens and CSS, the shell (sidebar and topbar), and cli serving the built page, its
   assets and the JSON API, with `pack.mjs` copying the build. CI installs Chromium.
3. **Backend.** The avatar line, the skills line on the agent data, tells to several members,
   projects, the start action, the Join commands, live updates.
4. **Run pages.** The graph test first, then the graph, the chat pane and its fold and peek strip,
   the thread, filters and hover, the box in its three modes with @ and @everyone, the member
   card with Join, the run head's Stop and Resume, home, the sidebar by project or status, Start.
5. **Build pages.** Workflow, agents and agent, skills and skill, MCP servers and server, with
   create and edit as disabled hints.
6. **Phone and checks.** The Team and Thread tabs, the bottom sheet, no sideways scroll at 375,
   the axe and keyboard checks, the proof screenshots next to E's.
7. **Switch.** Remove the old page (`packages/cli/src/page.ts`, `packages/cli/page/`, the
   transcript page) and its tests that only test it. Update the README's "The page" section, the
   sous skill in `packages/cli/skill/sous`, and add a `## <version> (unreleased)` entry to
   `CHANGELOG.md`. Run the live story. Push the branch and open the pull request.

## Gates

Each gate is done when the verifier's script for it passes and its evidence is in
`docs/proof/view/`.

1. Every screen in the spec table exists, and its screenshots at 1440x900 and 375x812, light and
   dark, sit next to E's in the proof folder with no difference a person would notice, or a
   written reason.
2. A run page shows the graph as its base. The chat pane folds to a rail and opens again. Folded,
   a strip on the graph shows what needs the person, with its action. No panel scrolls or moves
   the page.
3. The thread shows avatars, "to" chips, the person's messages on the right, a gate command as
   one line, and a failed handoff as one gray row. Hovering a message lights its arrow. Clicking
   an arrow or a member filters the thread, and "Show all" clears the filter.
4. The box answers a question, approves or sends back with a note, and sends a message. In the @
   list, one member, several, or everyone can be picked by mouse and keyboard. A message to
   several members reaches each one, and the thread shows it once.
5. A member's card opens on its node, or as a sheet on a phone. Join opens `sous join` in paradev
   or an installed terminal app. "Copy command" copies the command, and a toast says so.
6. The sidebar switches between Run and Build. Runs group by project or by status. Groups fold,
   and the browser remembers the choice.
7. The Build pages show a workflow with its graph and details, an agent with its avatar, model,
   effort, tools, skills, MCP servers, file, instructions and the workflows that use it, a skill,
   and an MCP server. Create and edit show as disabled hints.
8. An agent file's avatar line sets the avatar everywhere. A missing line gives a stable pick from
   the name. `sous check` names a bad line.
9. A running run's page shows a new message, a status change or a typing line within two seconds,
   with no reload.
10. Start begins each of the three sizes of run, and the new run's page opens.
11. At 375 wide, Team and Thread are tabs, and nothing scrolls the page sideways.
12. axe finds no serious or critical issue on any screen. Every action works from the keyboard,
    and focus is always visible.
13. The browser stories run in `pnpm test` on a temporary HOME, with no credentials, locally and
    in CI. The live story on Haiku at low effort starts a run whose member asks, answers from the
    page, and sees the run go on.
14. The old page and the transcript page are gone. The README, the sous skill and the changelog
    describe the new page.
15. `pnpm test` passes. The branch is pushed, a pull request is open on `AlexMaggioni/sous`, and
    the "Build & test" check is green. It is not merged.

## Repository rules that apply

- `AGENTS.md` holds the rest. The two packages become three. The architecture tables change only
  in their own commit, never to turn a red test green. Tests never write into the real home
  folder. A helper that two test files need goes in that package's `test/helpers/`. Docs stay
  plain and short.
- `main` takes only pull requests. Push the branch, then open the pull request with
  `GH_TOKEN=$(gh auth token -u AlexMaggioni) gh pr create -R AlexMaggioni/sous`. Leave the active
  gh account alone.
- Commit messages end with the co-author line the session gives. Never commit
  `docs/features/view/.DS_Store`.
- Never use a bare `git stash`.

## Decision log

Choices made while building, without the owner. Add one line each, with the reason.

- Decision: the page polls the open run and home each second. Reason: the old event stream read the deleted engine, and a second meets gate 9.
- Decision: a send to several writes one line per member, grouped by the first line's `seq`. Reason: grouping by text or by adjacent lines breaks.
- Decision: the new page is behind `sous serve --new-page` until stage 7. Reason: the old page's tests must pass until the switch. Stage 7 removed the flag.
- Decision: path routes with `base: "/"`. Reason: the server falls back to `index.html`, and `base: "./"` breaks nested paths.
- Decision: the known projects are the serve folder and each top run's project folder. Reason: E shows several projects, and runs record them.
- Decision: a run shows the avatars stored when it started, and an older run picks from the name. Reason: a half-bad line shows the same everywhere.
- Decision: `sous check` also checks agent files. Reason: gate 8 needs it to name a bad avatar line.
- Decision: a session has no graph and shows E's soloCard, a team run draws `next` and taken routes, and the team hint says any member may hand to any other. Reason: a team links every member to every other.
- Decision: Base UI Toast and Drawer, not sonner and vaul. Reason: both add a `<style>` tag the CSP blocks, and vaul is unmaintained.
- Decision: `CSPProvider` with `disableStyleElements`. Reason: ScrollArea and Select add style tags otherwise.
- Decision: ELK on the main thread from `elk.bundled.js`. Reason: a team has about ten nodes, and that file needs no worker or eval. Replaced in stage 4 by the port of `graph()`.
- Decision: the MCP list shows the kind and masked address, not tools, and no catalog reads rulesync. Reason: no file sous reads holds a server's tools.
- Decision: no `CALLERS` row for view. Reason: cli imports only its types.
- Decision: without Chromium the browser stories fail. Reason: a skipped story would pass a broken page.
- Decision: joined lasts while the hold's pid lives, with no leave button. Reason: the pid ends when the person leaves.
- Decision: the join line runs node on the server's `dist/cli.js`. Reason: an app opened from the Dock may not have `sous` on its PATH.
- Decision: E's thread kinds come from record fields. Reason: the record has no such kinds.
- Decision: setup shows done after its turn, also in a running run. Reason: E's data shows it, and setup's work ends with its handoff.
- Decision: Discard asks first. Reason: it deletes the run's files and worktree.
- Decision: browser stories use the playwright library under node:test. Reason: one runner for `pnpm test`, on the temporary HOME.
- Decision: panels focus with `preventScroll`, stay in the canvas and are not modal. Reason: gate 2 says no panel moves the page.
- Decision: localStorage prefs, each access in a try and catch. Reason: a private window can throw.
- Decision: Approve takes an optional note, and Send back is a tell to the asker. Reason: gate 4 asks for a note on both.
- Decision: filters and the member route replace the history entry. Reason: Back should leave the run page.
- Decision: port the old redaction and run it over the file texts the catalog sends. Reason: those files may hold a token.
- Decision: a user workflow's page has a project select. Reason: E says "in the project you pick".
- Decision: elkjs 0.12.1. Reason: npm marks 0.13.0 deprecated, 0.12.2 came out after 2026-11-21, and 0.12.1 has `lib/elk.bundled.js`. Replaced in stage 4: the view package no longer depends on elkjs.
- Decision: disabled Edit and New agent are `aria-disabled` buttons in a Tooltip. Reason: a disabled button shows no title.
- Decision: `?member=<name>` filters a run by a member with the card closed, and the phone's "See its messages" goes there. Reason: `/runs/$id/$member` always opens the card.
- Decision: the toasts are "Command copied", "Branch name copied", "Sent to everyone" and a refused POST's `err`, and E's "Copied" label swap goes. Reason: Copy command closes the menu, and gate 5 asks for a toast.
- Decision: Join is enabled in every state but not started. Reason: `sous join` sets the hold and waits for a working member's turn to end.
- Decision: a note entry is a centered gray line that matches no filter, and a refused entry is a gray row that matches a member filter on its sender. Reason: E draws neither, and neither has a route.
- Decision: the thread scrolls to its end when it opens, and on a new entry only within 40 px of the end. Reason: the page redraws each second, which would pull a reader away from older messages.
- Decision: Start preselects `here`, and its agent lists hold the user agents and the picked project's agents. Reason: `resolveAgent` finds no other project's agents.
- Decision: a working helper's card says "Working on its task.", and a member with no model shows "The program's default model". Reason: E has only a done helper and a fixed model.
- Decision: E's lane numbers bind the port of `graph()`. Reason: gate 1 compares shots.
- Decision: focus stays in the textarea while the @ list is open, and the box drives cmdk's controlled `value` with `shouldFilter={false}`. Reason: cmdk's own keys work only from its input.
- Decision: the `view` option of `serve()` is the only folder checked when given. Reason: the 503 test needs a folder with no `index.html`, and `pnpm build` makes `packages/view/dist`.
- Decision: the phone topbar keeps 8 px on its right, not E's 96 px. Reason: E's 96 px made room for the mock's theme control, which the page does not have.
- Decision: a top run's `needsYou` follows `page.ts groupOf` (the run or a helper), and its `needs` holds only its own questions, while a helper's shows on its helper row. Reason: a `Need` names no run, and the page answers a helper's question on the helper.
- Decision: a project's key is its folder, and its name is only shown. Reason: two projects can share a folder name.
- Decision: an MCP string hides a dotted token only when it starts with `eyJ` (DESIGN decision 25, amended). Reason: the old rule hid `mcp.linear.app`, which E shows.
- Decision: every Join app runs the line through a shell, and the line passes `process.execArgv`. Reason: the line sets `SOUS_HOME` and quotes its paths, and `startWorker` passes the node options.
- Decision: the Join apps are listed as paradev, Terminal, iTerm, Ghostty, and a join answers "Opened the session of <member> in <App>.". Reason: E names no order, and the answer names what opened.
- Decision: a bad avatar line makes `sous check` exit 1 but does not refuse `sous run`, and the page shows it as a warning. Reason: an avatar is only a picture.
- Decision: `everyone` is true only for a group of two or more lines that reaches every member but setup. Reason: a send to a session's one member is not E's "everyone" chip.
- Decision: a workflow missing a required input answers 409, as `sous run` exits 1. Reason: `teamOf` throws the same problem for both.
- Decision: the MCP rows follow the order the programs read their files, and a name in several files is one row with a config for each. Reason: E shows one row a name.
- Decision: a skill's and an MCP server's "Used by" match agent rows by name, an agent file that does not parse is a row with a problem, and the user agent folders are read once each by real path. Reason: the Claude config folder can be `~/.claude` itself.
- Decision: `knownProjects` checks folders with `place.ts isFolder` itself, and `api.ts` takes no `exists` argument. Reason: `isFolder` is pure enough for the tests, which make real folders.
- Decision: an agent or workflow entry that is a folder is skipped, and an MCP 404 names no project. Reason: reading a folder made every catalog GET answer 500, and `mcpView` reads every file.
- Decision: the graph's layout is a port of E's `graph()`, and elkjs is removed. Reason: ELK's layered run put reviewer above setup and moved verifier and done off the column, and one partition per member moved the column and put the helper 130 px below its member.
- Decision: the overseer is off the graph, the @ list and @everyone, and its thread entries use the helper avatar kind. Reason: E has no overseer, and the person never hands it work.
- Decision: Stop, Resume and Discard sit in the run head, and a member's card has Message and Join, or only Message when joined. Reason: E puts them in `runHead`, the contract has no stop for one member, and E's `joinActions` gives every member but a helper Message.
- Decision: the solo card says "the <agent> agent" when an agent file started the session, and E's "a plain Claude Code session" otherwise. Reason: a session started from an agent file is not plain.
- Decision: `/runs/$id` is the parent route of `/runs/$id/$member`. Reason: as siblings, opening or closing a card remounted the run page and lost the pane's fold and the node to focus.
- Decision: only a member node filters the thread. A click on done, "you" or a helper clears the filter, opens its card and marks its node, and Escape clears the card and the filter at once. Reason: E's end and helper clicks and its Escape call `clearSel`.
- Decision: Home shows one needs card a run with its oldest need and a muted "1 of N", and "Needs you" counts the cards. Reason: E counts waiting runs and shows one card a run.
- Decision: Home's head has "Start a run" at every width. Reason: E's CSS hides it nowhere.
- Decision: when the clipboard refuses, Copy command's toast says "Could not copy. The command is sous join <run> <member>.". Reason: the person still needs the command.
- Decision: a session's solo card has E's Join actions. Reason: E's `soloCard` calls `joinActions`.
- Decision: Start lists a workflow name once, the project's winning, and focuses the agent select when a team has no agent. Reason: `findWorkflow` picks the project's file first.
- Decision: the refused row is "<from> asked you, but nobody could answer, so it went on alone." with the question below it. Reason: `RefusedEntry.nobody` holds the question, not a member name.
- Decision: `ui/icons.tsx` keeps one check, one x and one down chevron in a shared part. Reason: two lanes each added `CheckIcon`, and the merged build failed on the duplicate export.
- Decision: `format.ts` gains `formatDuration`, ported from `a3294b40^`. Reason: the gate line's "passed in 41s" needs it.
- Decision: a style prop stands in where E's `style.css` has no rule, such as the card's position and width in its portal. Reason: `style.css` is E's file verbatim, and the CSP allows style props.
- Decision: a route label's name is "Route <from> to <to>" and the label's visible words, read from a hidden span, with the visible words hidden from screen readers. Reason: E's aria-label leaves out the visible words, which axe's label-content-name-mismatch fails.
- Decision: the route stops render after the nodes through React Flow's `ViewportPortal`. Reason: E's Tab order reaches the nodes first.
- Decision: the Join menu passes Base UI's `initialFocus` untyped. Reason: Base UI 1.9.0 reads it at run time but leaves it out of `Menu.Popup`'s type.
- Decision: the overseer's helpers are off the graph with it. Reason: a helper's edge needs its parent's node.
- Decision: Start's agent chips are a group, not a list. Reason: E puts "Add an agent" among the chips, and a list holds only list items.
- Decision: the rail's needs button folds the pane as its count does, and the person card's Answer opens the thread and focuses the box as the strip does. Reason: E's `data-act` values.
- Decision: kept as built: ask edges follow `team.asked` order, the sidebar's status groups sort by age, the run row's age is `aria-hidden`, `sous.folded` is never pruned, the prefs reset in a private window, the view chunk is over 500 kB, and the slack token in the MCP address shows as `••••` where E shows `xoxb-••••••••`. Reason: each matches E or costs nothing a person sees, and none is a gate; the masking hides a token's kind on purpose.
- Decision: Home's needs cards come only from running and waiting runs, so a stopped run with an open question shows once, under Finished. Reason: E builds needs only from waiting runs.
- Decision: a running session with no holder says "<member> is idle". Reason: E's `runRow` gives every single run a line.
- Decision: Start stays disabled until the picked workflow's inputs have loaded. Reason: an early click posted no inputs and got a 409.
- Decision: Start for a team with no agent anywhere shows the toast "No agents found. Add one to .claude/agents.". Reason: the disabled select can't take focus, and E has no such case.
- Decision: a click in `#canvas` clears the card and the filter unless it lands on a node, a route, the card or a button. Reason: E's handler clears on any other click there.
- Decision: Message leaves an open @ list or approval note open. Reason: closing them pushed `Box` past the 250-line cap for a function, and both close on Escape.
- Decision: the @ list is named "Mention someone". Reason: its popup is a dialog, and axe fails a dialog with no name.
- Decision: `?project` is the project's dir, URL-encoded, and `~` names the user's row, so every Build row links with it. Reason: with no `?project` sous serve answers with the serve folder's row first, so a user's agent that shares a name with the serve folder's had no URL.
- Decision: a catalog detail read that sous serve answered, such as a 404, does not retry, and a read with no answer retries up to 3 times. Reason: "No such agent" showed only after about 7 s of retries.
- Decision: a Build group's count shows once its list has loaded, and an agent with no model shows nothing in the age slot. Reason: E's counts come from loaded data, and E's agents all have a model.
- Decision: a workflow's warning slot says "N problems" titled "sous check failed", "1 warning" titled "sous check has a warning", or "N warnings" titled "sous check has N warnings". Reason: G9, with E's title for one warning.
- Decision: Start re-reads Home after a post without waiting for it, so its button enables before Home is read again. Reason: the post's answer is what Start acts on, and Start leaves the page on success.
- Decision: a workflow's last runs list newest first by start time. Reason: the contract and `listRuns` sort that way, though E lists r-7k2m before r-3f9a.
- Decision: triage's warning keeps catalog.ts's sentence, "The member triager has no agent file triager, so it runs as a plain Claude Code session.". Reason: E's line is the mock's wording, and the code's names the file.
- Decision: the router writes `~` in a search as it is, not as `%7E`. Reason: URLSearchParams escapes it, and `?project=~` should read as typed.
- Decision: an MCP row links with no `?project`. Reason: sous serve has one MCP page a name, with every config of that name.
- Decision: a typed detail URL with no `?project` shows the serve folder's thing, else the user's, else the first other project's, and turns no sidebar row on. Reason: every row of the page links with `?project`, and a typed URL names no row.
- Decision: a link from a run or a workflow to an agent, a workflow or a skill carries the dir it runs in, and sous serve answers with that project's thing, else the user's. Reason: that is the order a start resolves in, and the run knows its project, not the file's place. The sidebar row turns on only when that project holds the thing.
- Decision: an MCP list row shows the distinct kinds and the first config's address, with no scope. Reason: G14 and DESIGN section 4 name only those; a server's page lists each config's scope.
- Decision: an agent list row with no model shows only its program. Reason: E's row is "<program>, <model>", and "default" belongs on the agent page (G13).
- Decision: a failed list read shows its message above an empty list. Reason: E has no such case, and the frame keeps its head.
- Decision: the Tools row shows "all" for no tools line or an empty allow list, the allow list, "all but" the deny list, or both as "<allow>, not <deny>". Reason: G13 covers allow and deny alone.
- Decision: an empty skills line shows a muted "none", and an agent with no instructions shows an empty box. Reason: E has neither case.
- Decision: the agent page's "sous check" section shows only when the agent has problems. Reason: E's workflow page does the same.
- Decision: the avatar swatches are named "Avatar shapes and colors". Reason: G12 asks for a name and gives none.
- Decision: the MCP page shows each config as its own block, then one Used by block for the server. Reason: Used by belongs to the name, not to a config.
- Decision: a project or local MCP config with no project shows the bare scope word. Reason: the contract allows it, and E has no such case.
- Decision: on the workflow page a route label is a focusable button that selects nothing, and a click on it closes the card. Reason: E's route labels are buttons, and E's click handler filters by route only on a run page.
- Decision: the workflow card shows Model only for a member with an agent file, and its Agent row says "built in" for setup. Reason: E's popMember on a workflow.
- Decision: on the workflow page, done and "you" open E's end cards with no run. Reason: E's click handler opens popEnd on a workflow page too.
- Decision: a workflow with problems shows an empty canvas. Reason: G9, and the contract sends no team.
- Decision: a route's run command shows as the file writes it, with input placeholders left in. Reason: the workflow page shows the file, not a run.
- Decision: the workflow page's Details tab sets the runview's tab-thread class, and the Team and Details tabs show only at 760 wide or less. Reason: `style.css` hides the canvas or the pane only by tab-team and tab-thread, as E's setTab does.
- Decision: a user's workflow gets a Project select above Start, with here picked, and Start waits for Home. Reason: E's "in the project you pick" needs a place to pick it, and a start needs a project.
- Decision: the workflow's Start leaves blank inputs out of the post and checks no required input first. Reason: Start's rule, and G8.
- Decision: an input shows its description as its placeholder and as a hint below it. Reason: DESIGN section 11 asks for the hint, though E's pane has none.
- Decision: a workflow's warnings show as written, and the last runs' ages are read when the page draws. Reason: the contract's warnings carry no "warning: " prefix, and the catalog reads do not poll.
- Decision: the workflow page's source box takes focus with the Tab key and shows the focus ring. Reason: axe's scrollable-region-focusable rule fails a box that scrolls and cannot take focus, and E's box scrolls.
- Decision: the build pages' browser story checks no sidebar row for a name that the user and a project share. Reason: E's catalog has no such pair, and the fixture holds E's catalog; the view's tests cover the pair with their own data.
- Decision: the build pages' story starts a team of painter and sketcher, so gate 8 checks painter's avatar on its agent page, its sidebar row, its graph node and its thread message, and sketcher's pick on its page, its row and its node, at first and after a reload. Reason: gate 8 says "everywhere", and a session draws no graph node.
- Decision: the screen list in the cli's test helpers is a function of the fixture, not a constant. Reason: the fixture's project dirs are temporary, and the workflow, agent and skill screens link with `?project` as their sidebar rows do.
- Decision: the screens story shoots E only when SOUS_PROOF_DIR names a folder, and then writes E's and the page's shots and screens.md there. Without it, the page's shots go to a temporary folder. Reason: E's shots and the file are proof for docs/proof/view/, and `pnpm test` must not write into the repository.
- Decision: the screens story checks that Newsreader has loaded as a FontFace before it shoots E. Reason: a shot taken before the font loads shows the fallback serif, and the pair then differs for no reason.
- Decision: each shot waits 300 ms after its ready selector. Reason: the graph's layout and the thread's scroll settle within that time on this machine, and the default run stays under 40 s.
- Decision: the screens and width stories fix the page's clock at FIXTURE_NOW with reduced motion. Reason: the ages then read as E's, and no transition is caught halfway.
- Decision: on a phone, a list row's right column takes at most half the width and ends in an ellipsis. Reason: an agent's Used by row with a long description widened its page to 478 px. PLAN named a min-width, but a max-width is the rule that stops the overflow.
- Decision: the run head's Works in folder and the workflow page's file path break anywhere, at every width. Reason: a long absolute path widened the page on a phone, and the break never shows on a desktop's short paths.
- Decision: the thread pane takes a `shown` prop, true when the pane is open on a desktop or the Thread tab is on a phone, and the thread scrolls to its foot each time it turns true. Reason: on a phone the pane is never folded, so the thread opened at its top.
- Decision: openThread sets the Thread tab and unfolds the pane at every width. Reason: one call serves both layouts, and a stage 4 test opens the pane by it on a desktop.
- Decision: the run head's tabs render at every width, and the CSS hides them above 760. Reason: E does the same, and the page then has one tree for both layouts.
- Decision: the sidebar's project groups and the Build lists sort by name, where E keeps its data's order. Reason: sous has no order of its own for projects, agents, skills or MCP servers, and a name sort keeps a row in one place across reloads.
- Decision: a message's text stays Markdown, with its blocks drawn as E's pre-wrap text reads: one empty line where the text has a blank line, lists at the text's left edge, headings at the text's size in bold, and a pending approval's draft as plain text in E's `.draft`. Reason: members write Markdown, and E's look is plain text.
- Decision: a phone's topbar on an MCP server's page names the server, where E's says "MCP servers". Reason: every other detail page's topbar names its thing, as E's skill page does.
- Decision: a workflow run's title is its workflow's name and the first input sous recorded for it, "implement-ticket TK-142", and any other run's title is its brief's first sentence without one trailing period. Reason: E shows the ticket's own title, which lives in Linear, not in sous, and four runs of one workflow all read "implement-ticket" without the input.
- Decision: the thread leaves out the message sous writes from the person to setup with the setup prompt. Reason: the person never wrote it, and E's thread has no such entry.
- Decision: the fixture's implement-ticket route to the reviewer runs `pnpm test`, where E's runs "{{test}}". Reason: sous runs a route's command as written and gives each input as SOUS_INPUT_<NAME>, so "{{test}}" would run as is in bash.
- Decision: Home's needs cards come newest need first. Reason: E's do, and the server lists runs in its own order.
- Decision: a path under the person's home shows as "~/..." on every page, and links keep the whole folder. Reason: E reads "Works in ~/code/web", and a whole path broke the run head in three lines on a desktop.
- Decision: a message's brief entry shows the brief's first paragraph, the text up to its first blank line, and E's "The full brief" toggle when the brief is more than 20 characters longer. Reason: sous writes the whole brief as the entry, so E's toggle never showed, and a first sentence cut a brief that starts "1." or "e.g." to nothing. E shows r-9d4c's one-paragraph brief whole.
- Decision: a working member's line words the common tools as E does, "reading src/lib/date.test.ts" and "running pnpm test", and keeps "using <tool>: X" for any other tool. Reason: E's words, and sous knows only the tool's name and its argument.
- Decision: the setup entry reads "<name> readied the worktree: <message>", or "readied the folder:" when the run works in place. Reason: E's words, with the place sous knows.
- Decision: ages floor, so 6 h 50 m reads "6h ago". Reason: E's ago() floors, and the run head and the sidebar row then agree.
- Decision: the workflow page's Start stacks each input's label above a full-width box with no hint line. Reason: E's form, and the Inputs table above it already gives each description. This replaces decision 102's hint line; the description stays the placeholder.
- Decision: the workflow page's Brief joins a paragraph's lines as Markdown does and keeps the {{name}} marks. Reason: E's paragraph runs on, and the file's hard wrap is not something the reader wrote for the page.
- Decision: the disabled Edit and New agent buttons take E's opacity 0.5 through a style prop. Reason: they are aria-disabled buttons in a Tooltip, which E's `.btn:disabled` rule does not match.
- Decision: a workflow run whose first input is empty reads as the workflow's name alone, even when a later input has a value. Reason: "implement-ticket pnpm test" would name the wrong thing.
- Decision: the thread leaves out every message from the person to setup whose text is the setup prompt, not only the first. Reason: a message with the prompt's exact words comes from sous, not from the person.
- Decision: a search tool names its pattern before its folder, "searching formatDay", and Codex's file changes read as "editing" with each path. Reason: the pattern is what the member looks for, and Codex records its changes under Edit.
- Decision: a message's Markdown block sits one line of its own height under the block before it only where the text has a blank line between them, and touches it otherwise. A list has no indent, its markers sit inside it, "- " for a bulleted list and "1." for a numbered one, and a nested list indents 2ch. Headings are 1em in bold. All of it goes through style props the Markdown renderer sets. Reason: E prints the text with pre-wrap, so a line under another touches it and "1. ..." starts at the left edge, and style.css takes no new rule.
- Decision: a brief at most 20 characters longer than its first paragraph shows whole, with no toggle. Reason: E's rule, and no text is hidden behind a toggle that adds little.
- Decision: a pending approval's draft in the thread shows its hidden characters as codes, as the rest of the thread's plain text does. Reason: the thread's one rule for text the person approves.
- Decision: ages a day or more away read "Nd ago" or "in Nd", not a date, and "just now" covers under one minute either way. Reason: E's ago() floors and has no dates, and with flooring a 50 s gap would read "0m ago".
- Decision: the disabled Edit and New agent buttons also take E's default cursor and keep their background on hover. Reason: E's button:disabled and .btn:disabled:hover rules, which an aria-disabled button does not match.
- Decision: GET /api/home names the user's home folder, and the page shortens the paths it shows, while links and posts keep the whole path. Reason: one field in the contract, and the server stays the only reader of the home folder.
- Decision: the focus walk and the keyboard paths run in the light theme only, and axe runs in both. Reason: focus and keys do not change with the theme, and the walk is the story's slowest part.
- Decision: the text fields, the box and the needs card show focus as a 1 px box-shadow in E's edge color, written in flow.css. Reason: E's text fields set outline none and draw no ring, and gate 12 asks that focus always shows. style.css stays E's file.
- Decision: a route with no label gets a 12 px focus stop that draws an outline when the keyboard reaches it. Reason: the stop was a hidden 1 px box, so the keyboard reached it with nothing to see.
- Decision: the run page stops reading a run while its discard posts, and drops it from the cache once Home shows. Reason: the page read the gone run and logged four 404s.
- Decision: the thread shows setup's note above the brief. Reason: sous writes the brief when setup hands to the start member, so the note comes first in the run's own order. E shows the brief first.
- Decision: the Build sidebar lists billing-api's setup agent, so the fixture shows six agents where E shows five. Reason: sous adds the member setup only when the project has the agent file, and the page lists every agent file.
- Decision: a brief's first sentence, for a run's title, ends at the first ".", "?" or "!" that a space follows and whose word before it has a letter and no period of its own. Reason: "1. Read the ticket." and "Use e.g. the queue." were cut to "1" and "Use e.g".
- Decision: setup's note lowercases the first letter of its text when the next letter is lowercase, so "Installed the packages" reads "installed the packages" and "TK-139" stays. Reason: E's words, "setup readied the worktree: installed the packages".
- Decision: the MCP page's Used by row sits in the last config's list, once. Reason: E has it in the one list, and the separate section added a gap above it.
- Decision: a relative SOUS_PROOF_DIR is read from the repository root. Reason: the package's test script runs in packages/cli, so docs/proof/view would have landed in packages/cli.
- Decision: a list item whose first block is a paragraph shows that paragraph inline, so the item's marker sits on the paragraph's first line. Reason: with markers inside the list, Chromium draws the marker on a line of its own above a block paragraph, 21.7 px above the text.
- Decision: `sous serve --new-page` exits 2 as an unknown flag, like any flag sous does not take. Reason: the flag was never released, so nothing needs it to keep working.
- Decision: the old page's addresses, /page.js, /page.css and a member's transcript address, answer 200 with index.html like any other page path, and the page shows its not-found text. Reason: one rule for every address that is not the API or an asset, and an old link lands on the page.
- Decision: the switch's tests start a real `sous serve` with no flag and compare the body with the view's built index.html, so they need `pnpm build` first. Reason: that way main.ts's flag handling is tested too, and the page served is the one that ships.
- Decision: markdown.ts keeps only `plain`, which takes the Markdown marks out of a one-line summary in the page's JSON. Reason: the page draws a whole message's Markdown itself, and no other caller used the HTML helpers.
- Decision: the cli build stays a plain `tsc -b`, which leaves an old dist/page.js in a checkout built before the switch. Reason: a release builds in CI from a fresh checkout, where no old file exists, and a clean step would slow every local build.
- Decision: the page goes into the changelog's 0.2.0 (unreleased) section as a "### The page" part, with no new version header, and `resume --note` stays among the gone flags while `approve --note` is listed as new. Reason: 0.2.0 is not released, and 0.1.0's resume took --note.
- Decision: the README and the changelog say the strip on the graph shows what needs the person, or else the last message. Reason: that is what graph/strip.tsx shows.
- Decision: the sous skill tells the agent to give the user `sous serve` to type when a run waits for them, and not to run it. Reason: serve runs until stopped, as the skill already says of `sous join`.
- Decision: AGENTS.md and the README's package table name `view` as the third package. Reason: the architecture test has three packages since stage 2, and the prose said two.
- Decision: the old page's action tests read GET /api/home and /api/runs/<id> and post tell, approve, stop and resume as the page does, in page-actions.test.ts, and page.test.ts goes. The checks of HTML markup (bold and list tags, a command's output behind a click, the SVG) go, since the view's tests check that drawing. Reason: ruling Q4, and the JSON holds every value the HTML showed.
- Decision: the run's approval need stands for the page's Approve and Send back buttons, since the run's `can` flags have no approve flag. Reason: the page shows those buttons for an approval need.
- Decision: the fake tests and the live stories read the JSON with one helper, test/helpers/api.ts, and the live stories' page.ts goes. Reason: AGENTS.md puts a helper two test files need in test/helpers/.
- Decision: live story 5 reads the run's needsYou and needs in /api/home where it read the "needs you" group. Reason: the JSON lists runs newest first, and the page groups them itself.
- Decision: live story 17 folds the thread, checks the strip's question, opens the box from the strip and answers there, on desktop in the light theme. It also checks the thread's four messages and that the picker took two turns. Reason: the strip and the box are the two places the page asks the person.
- Decision: the view's test/markdown-inert.test.tsx checks that HTML in what an agent writes shows as text and a javascript: link gets no address, in the page's Markdown component. Reason: the old markdown() test checked that, and stage 7 removed it with that code.
- Decision: `centerGraph` scrolls nothing when an element in the canvas has the focus. Reason: on a busy machine, Tab reached r-2b7e's "you" node at 375 before the frame that centers the graph, and the centering then scrolled the canvas to another node and left the focus out of view.
- Decision: the agent page's Tools row leaves out `mcp__<server>` for each server of the MCP servers row, unless the allow list names nothing else. Reason: sous adds those entries to the file's list so the session can use the servers' tools, and E's Tools row shows the file's list, such as writer's "Read, Grep, Bash(git log:*)". An `mcp__<server>` entry the file lists itself is left out too, and the MCP servers row still names that server.
- Decision: Start's "A team of agents" form opens with no agent picked. Reason: E's form opens with implementer and reviewer, which are its sample data. A form that opened with agents the person did not pick would start agents they did not choose.
- Decision: Join in paradev finds paradev's project for the member's folder, the one in `paradev projects list --local --json` whose folder is the main checkout of the folder's repository or the folder itself outside git, passes it as `--project` to `worktrees open` with `--json`, and reads the workspace's id from the JSON. With no such project it fails with what to do. Reason: the lead's QA with paradev 2.0.12 found that `worktrees open` needs `--project`, and that paradev prints JSON under an agent's environment even with `--quiet`.
- Decision: the card beside a node has `sticky` on its positioner and a `max-height` of `--available-height`, and scrolls when its content is taller. Reason: at 1100x640 no side of reviewer's node had room, so the card went under the node and ran past the window's foot, out of reach. E's place() keeps the card in the window the same way.
- Decision: a document is a `variant="doc"` prop on `Markdown`, and the chat variant is untouched. Reason: the thread must render as before, and a document needs real headings, lists and tables.
- Decision: a document's headings keep their Markdown levels. Reason: the author's levels carry the outline, and axe passes.
- Decision: a document's code block and table box take the focus with Tab, and a table scrolls in a `div.doc-table`. Reason: axe fails a scrolling box the keyboard can't reach.
- Decision: a document's text is 14 px at 1.6, its headings 20, 17, 15 and 14 px, and every heading and bold word is weight 500. Reason: the page loads Plex Sans only at 400 and 500.
- Decision: a document's code and tables use `--bg-selected`, `--band` and `--border-strong`, and a wide table scrolls inside its box. Reason: tokens only, and no sideways page scroll at 375.
- Decision: the skill page leaves Instructions out when the body is empty, and the agent page keeps its section. Reason: an empty box under a skill says nothing.
- Decision: the cli fixture's writing-tests skill has a full Markdown body, checked by width.test.ts at 1440 and 375. Reason: the story needs each part of a document.
- Decision: the Search row sits above the Run and Build switch, and a phone has a Search button at the topbar's right end. Reason: the search covers both modes, and a phone's sidebar is a closed drawer.
- Decision: the palette ranks its rows and groups itself, with cmdk's `defaultFilter` as the score. Reason: cmdk never reorders the groups.
- Decision: the palette's highlight returns to the first row when the query changes, and cmdk's Vim keys are off. Reason: Ctrl+K would move the highlight.
- Decision: an empty query shows at most 5 rows a group, the runs that need you first. Reason: the needs come first everywhere on the page.
- Decision: the search never reads a message's or a need's text. Reason: the owner limited it to names, titles, projects and descriptions.
- Decision: "Nothing matches" is a `role="status"` region outside the list. Reason: axe fails a list with anything but rows, and a screen reader hears it.
- Decision: the sidebar's choice is "hidden" under `sous.sideHidden`, and the hidden sidebar is inert. Reason: inert takes it out of the tab order and the accessibility tree.
- Decision: with the sidebar hidden, `.page`, `.run-top` and `.canvas-hint` start 56 px from the left. Reason: the Show button then covers nothing.
- Decision: Cmd+K and Cmd+B work from a field, and Cmd+B does nothing on a phone. Reason: a person writing should not have to leave the box to search.
- Decision: the shortcuts do nothing while an input method composes or the @ list is open, but still prevent the browser's default. Reason: the @ list drew over the palette, and Ctrl+K would reach the address bar.
- Decision: a shortcut goes by the typed letter when it is Latin, else by `event.code`. Reason: Dvorak keeps its B, and a Russian layout uses the B key's place.
- Decision: the palette's scrim and popup sit at z-index 70 and 71, above everything else. Reason: no popup may draw over the palette.
- Decision: the curves are `--ease-out`, `--ease-in-out` and `--ease-drawer`, each duration is a token, and nothing eases in. Reason: Emil Kowalski's rules, which the owner pointed to.
- Decision: the durations run from 100 to 260 ms, an exit is 140 ms, and the 300 ms limit leaves out the spinner and the typing dots. Reason: each answer to the person stays under 300 ms.
- Decision: a popup grows from scale 0.96 at its trigger's side, a dialog keeps `translate: -50% 0` for its centering, and a phone's dialog has none. Reason: no scale from 0, and the translate put the phone's sheet half off the screen.
- Decision: the member card enters with `.enter` and `@starting-style`, shows still on page load, and closes with no motion. Reason: Base UI plays no transition for a popup that mounts open, and the route change removes the card.
- Decision: a phone sheet slides on `--ease-drawer` and follows a swipe. Reason: Base UI sets `--drawer-swipe-movement-y` as the finger moves.
- Decision: the pane slides in only when it opens again after a fold. Reason: nothing moves on a page load.
- Decision: a project group's panel always holds its runs that don't wait, so it folds shut on its height too. Reason: the panel emptied before Base UI could close it.
- Decision: the sidebar slides away. Its column narrows to 0 and clips it at full width, the page tops move with it, and it turns invisible at the end and stays inert. Reason: its edge stays at the column's, and its text never wraps.
- Decision: a message fades in when it is past the thread's length at the page's first current read, one at most a second older than the visit. Reason: a message written while the person was away faded in on their return.
- Decision: nothing moves on a page load, a page change or a hover, nor the graph, the palette, the tabs and the toggles. Reason: the owner's plan, and the graph's edges cannot follow a gliding node.
- Decision: reduced motion keeps the fades and drops the rest. Reason: a fade moves nothing on the screen.
- Decision: loaders read a page's data first, for 1000 ms at most, a hovered link reads ahead, and a visit reads again an answer a second old. Reason: no empty frame first, and a page shows what it holds now.
- Decision: the root route reads `/api/home`, and the router gets the query client from its context. Reason: short paths need the home folder before the page shows.
- Decision: the shell reads the palette's four lists when the browser is idle after the first page, and the palette keeps its full height for an open that began before one came. Reason: the palette grew on its first open.
- Decision: Base UI's CSS variables get defaults in tokens.css. Reason: the tokens test.
- Decision: the stories wait for `settled(page)` before they look or run axe, and motion-css allows `visibility`, and the page tops' padding. Reason: axe checked a dialog at opacity 0.
- Decision: the thread pane folds as its column narrows to the rail, and fades. Reason: the owner found the fold had no motion.
- Decision: a page that comes in fades in and rises 4 px in 180 ms, and only fades with reduced motion. Reason: the owner asked for a smoother page change.
- Decision: the sidebar's logo and the favicon are the sous mark of docs/brand. Reason: the owner asked for the real logo.
- Decision: every control changes its colors on --dur-color and scales a little under the press. Reason: the owner asked that every button move, and the same way.
- Decision: every sidebar group folds from its head, and a folded project hides its waiting runs too. Reason: the owner asked for it.
- Decision: the Build lists have no page, and a Build head folds its list. The Build switch opens the last Build page, else the first workflow. Reason: the owner said the lists need no page of their own.
