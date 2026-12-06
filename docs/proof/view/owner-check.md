# What the owner should check

The build made these choices without the owner, or found these things while it ran. A proof that
cites "an owner-check item" means an item on this list. The decisions are in DESIGN.md section 10
and in PLAN.md's decision log.

## From the stages

- Decision 18 and decision 25 in PLAN's log.
- The order in which a name clash between a project's file and the user's file resolves.
- The favicon's color in dark mode.
- elkjs is gone. The graph's layout is a port of E's graph() (stage 4).
- The phone topbar padding: 8 px against E's 96 px.
- The router.load() effect.
- SKILL.md's tell and check lines (stage 7).
- A session's solo card says "the <agent> agent" when an agent file started it. E shows only the
  plain-session case.
- On a phone, a Used by row's right column shrinks with an ellipsis, because E itself scrolls
  sideways at 375.
- E's screenshots run only in the proof run, since E loads Google Fonts over the network.
- Stage 4 kept these as built: the ask edge order, the status group sort, the age span hidden
  from screen readers, sous.folded never pruned, prefs in a private window, and the 500 kB chunk.
- The slack token in the MCP address shows as `••••`, where E shows `xoxb-••••••••`.
- A route label's screen-reader name adds its visible words to E's "Route a to b" (decision 61).
- The text of Copy command's failure toast (decision 57).
- The Join menu's untyped initialFocus (decision 63). A Base UI update could break it, and the
  Join tests would catch it.
- Message on the member card was first left out, then put back in the stage 4 review (decision
  51).
- The graph centers when a run opens, not on every update, so a team that grows mid-run stays
  where it was until the page opens it again.
- `?project` holds the project's folder, URL-encoded, or `~` for the user's. A typed address with
  no `?project` shows the serve folder's file first.
- The workflow card shows Model only for a member with an agent file.
- The names "Claude Code" and "Codex" are written once, in format.ts.
- A user's workflow gets a Project select above Start, with the serve folder picked. E's pane has
  no select.
- A run's or a workflow's link to a user's agent carries the run's project folder, such as
  /agents/reviewer?project=<billing-api folder>, and `sous serve` falls back to the user's file
  (decision 84). The sidebar row of the user's reviewer is then not lit.
- E's workflow runs "{{test}}" as a route command, but sous runs a route's command as written in
  bash and gives inputs only as SOUS_INPUT_<NAME>. `sous check` does not flag a {{name}} in a
  route command. The fixture runs `pnpm test` instead. A check rule or a fill would close this,
  outside this branch.
- A run's title. A workflow run reads "<workflow> <first input>", such as "implement-ticket
  TK-142", where E reads the ticket's title from Linear. Any other run reads its brief's first
  sentence.
- The sidebar's project groups and the Build lists sort by name, where E keeps its data's order.
- A message stays Markdown, drawn to look like E's plain text. A pending approval's draft is plain
  text in E's box.
- The fixture's runs have a setup member, so r-7k2m's card lists 6 agents where E lists 5, and its
  brief reads 17m ago where E's reads 18m.
- The MCP page has no Tools row, as sous does not know a server's tools without starting it, and
  its list rows show the kind.
- Start's selects show Base UI's chevron, not the browser's arrow.
- The setup prompt sous writes from the person to setup no longer shows in the thread.
- Start's input hint line is gone, as in E's form, and the description stays the placeholder. This
  undoes stage 5's hint.
- Ghostty is not installed on this machine, so Join's Ghostty command was never opened for real.
- The thread shows setup's "readied the worktree" note above the brief, as sous writes them. E
  shows the brief first.
- The Build sidebar lists billing-api's setup agent, 6 agents against E's 5, since sous needs the
  project's setup agent file to add setup.
- A message's Markdown lists draw at the text's left edge with "- " and "1." markers, and blank
  lines show only where the text has them. A message with nested lists or a table is worth a look.
- The Join menu lists only the apps found on this machine, so it shows no Ghostty here, where E
  lists it.
- Live story 17 asserts the picker took exactly two turns. If Haiku ends a turn without a handoff,
  sous adds a turn, and the story fails although the page and the run worked.

## Found while checking the gates

- Start's "A team of agents" form opens with no agent picked, where E shows implementer and
  reviewer chips (decision 169).
- Join in paradev needs the project added in paradev first. Without it, Join fails with "paradev
  has no project for <main checkout>. Add the project in paradev, or join in another app."
  (decision 170).
- Join in paradev takes the main checkout as the parent folder of `git rev-parse
  --git-common-dir`. That is wrong for a submodule and for a bare repository with worktrees.
- Join into a new worktree shows Claude Code's trust prompt for that folder before the session.
- In the lead's live QA run, a team member with nothing left to do answered each nudge "Continue,
  or hand off when you are done." with another turn, and spent Haiku tokens until the run was
  stopped.
- The live tests' helper leaves its `sous-live-*` folders in `$TMPDIR`. The build deleted the 6
  from 2026-12-06. 97 from 2026-12-04 are still there.
- `sous check` prints two problems of one agent file on one line (gate 8).
- A send to every member shows one "everyone" chip in the thread, not one chip per member (gate
  4).
- Gate 4's check notes that under Node 24.2 an awaited `t.test()` returns before its subtest runs.
  Nobody checked that claim on its own.
- A very fast Tab can move the focus out of the Discard dialog or the phone's card sheet.
- On a phone, an address with a thread filter opens on the Team tab, not on Thread.
- Gate 1's drift limit is 1.5 points of a screen's pixels. A change smaller than that passes the
  drift check without a second reading.
- `test/with-temp-home.mjs` removes CLAUDE_CODE_OAUTH_TOKEN but passes ANTHROPIC_API_KEY through.
  With that key set, a default test that reached Claude would use it.
- One cli test failed once on commit 3a9dec01, in a rerun of gate-15.sh while the machine's load
  average was 54 on 14 cores: 558 passed and 1 failed. Eight other runs of `pnpm test` on that
  commit passed, and so did CI. The run's full log was not kept, so the test is not known. A
  story that waits on a timer under load is the likely kind, as with decision 167.

## From the round after the build

- Cmd+K and Cmd+B work from inside a field, the box included, as in Linear and Slack (decision
  195).
- The palette's order. The name counts most, then the title, the project and the description, and
  a group sorts by its best row (decision 188). Try the queries you use.
- While the sidebar is hidden, each page starts 56 px from the left, to leave room for the Show
  button (decision 194).
- The motion's durations come from Emil Kowalski's rules, and no person has judged them on the
  page (decision 200). Open a card, a menu, a dialog and the phone sheet, fold the pane, a project
  group and the sidebar, and watch a message arrive.
- The member card closes with no motion (decision 202).
- A graph member does not glide when the graph changes, which the plan had listed (decision 208).
- A link the pointer rests on reads its page ahead, and a visit to a page whose data is a second
  old or more waits for one read, up to a second (decision 210). On a slow disk, a click can wait.
- The page reads the four Build lists once it is idle after the first page, for the palette, even
  when the person never searches (decision 212).
- At 800 wide, a run page's header wraps onto fewer lines as the sidebar slides away, so the graph
  below it moves up by as much as 104 px in one frame. The main area's width causes it, not the
  slide's padding.
- A message written within a second of a hover can still fade in after the click, since an answer
  under a second old counts as current (decision 207).
- On a home with nothing in it, a palette that opened before its lists came stays 467 px tall and
  empty until it closes (decision 212).
