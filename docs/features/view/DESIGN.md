# Design of the new sous page

Its rules for the page's look, motion and access still hold. What the page shows is in `docs/features/steps/DESIGN.md` 10.4 and its decisions.

This file is stage 1 of `PLAN.md`. It gives the JSON the page reads, the routes, the backend
changes, the files, the tests and the commit order for mock E. PLAN.md holds the goal, the owner's
decisions and the gates. Paths in `packages/cli/src` are named without that prefix. Section 10
lists the choices made here without the owner. Section 11 lists each behavior of E's `app.js` with
the file that builds it.

## 1. The JSON contract

The types live in `packages/view/src/api/contract.ts`. It imports nothing, so no `.ts` path
reaches cli's `tsc` through it. cli imports them with `import type ... from "@sous-run/view"`, so
nothing of the view ships in cli's code. Each comment names the cli source as file and function,
and "new Bn" names the change in section 3 that makes it. `api.ts` is a new cli file (B8).

```ts
export type RunStatus = "running" | "waiting" | "done" | "failed" | "stopped" | "interrupted"; // show.ts shownStatus
export type Program = "claude" | "codex"; // store.ts ResolvedAgent.program
// new, api.ts sizeOf. workflow when RunRecord.workflow is set, session for one member besides setup and overseer.
export type Size = "session" | "team" | "workflow";
export type Shape = "circle" | "square" | "hex" | "blob" | "drop"; // new B1, avatar.ts SHAPES
export type Color = "sage" | "lavender" | "teal" | "rose" | "olive" | "sand" | "slate" | "stone"; // new B1, avatar.ts COLORS
// new, api.ts memberWord, E's eight member states. The rules follow the block.
export type MemberWord = "working" | "asking" | "done" | "idle" | "joined" | "failed" | "stopped" | "not started";

// new B1. picked says, for each key, that avatar.ts pickAvatar chose it from the agent's name.
export interface Avatar { shape: Shape; color: Color; picked: { shape: boolean; color: boolean } }
export interface MemberAvatar { member: string; agent: string; avatar: Avatar } // new B1, in team order
export interface Project { name: string; dir: string } // new B4
export interface Answer { code: number; out: string; err: string; run?: string } // serve.ts Answer, run new B5
export interface Missing { error: string } // new B8, the body of a 404 from /api
export interface Join { run: string; member: string; can: boolean; why?: string; command: string } // new B6

export interface Home { // GET /api/home
  version: string; // home.ts VERSION
  userHome: string; // home.ts userHome, so the page shows a path under it as "~/..."
  here: Project; // new B4, the folder sous serve started in
  projects: Project[]; // new B4, api.ts knownProjects, here first
  runs: RunRow[]; // helpers.ts topRuns, newest first
}
export interface RunRow {
  id: string; createdAt: string; endedAt?: string; result?: string; reason?: string; // RunRecord
  title: string; what: string; // api.ts titleOf and rowWhat
  status: RunStatus; // show.ts shownStatus
  size: Size;
  project: Project; // new B4, of RunRecord.projectDir
  needsYou: boolean; // the run or one of its helpers needs the person, as the old page's groupOf did
  needs: Need[]; // show.ts openQuestions, oldest seq first
  holder?: { member: string; state: MemberWord; now?: string }; // new, api.ts holderOf, now as in MemberView
  avatars: MemberAvatar[]; // new B1
  helpers: HelperRow[]; // helpers.ts helperTree
}
// show.ts openQuestions, kind from Message.approval. next is new, the run command of the asker's
// route to done, for the hint "Approve runs <next> next."
export interface Need { member: string; kind: "question" | "approval"; seq: number; text: string; at: string; next?: string }
export interface HelperRow {
  id: string; name: string; member: string; // store.ts Helper. member started it.
  status: RunStatus; needsYou: boolean; depth: number; // of the helper run, depth from helperTree
  task: string; result?: string; // new, the helper run's RunRecord.brief and result
  last?: string; // new, api.ts lastSaid of the helper run's team.start
  joined: boolean; // new, that member's MemberState.hold has a live pid
  join: Join; // new B6
}

export interface Run extends RunRow { // GET /api/runs/<id>
  // RunRecord's fields of the same name
  folder: string; place: "worktree" | "folder"; branch?: string; brief: string; handsOff: boolean;
  workflow?: { name: string; file: string }; inputs: Record<string, string>;
  limit?: { member: string; until: string }; parent?: { run: string; member: string; name: string };
  team?: TeamGraph; // new, api.ts graphOf. None for a session (decision 8).
  members: MemberView[]; // workflow.ts Team.members, setup first
  thread: ThreadEntry[]; // store.ts readThread, through api.ts threadOf
  can: { tell: boolean; stop: boolean; resume: boolean; discard: boolean }; // new, built in api.ts runOf
}
export interface TeamGraph {
  start: string; members: string[]; // workflow.ts Team.start and the Team.members keys, setup first
  routes: RouteView[]; // new, api.ts graphOf (decision 8)
  asked: string[]; // new, members with an approval route or a message to the person
}
// workflow.ts Route. to is a member, PERSON or DONE, and run is the gate command. next is true when
// Member.next names it. taken, failed, last and failLast are new, from api.ts routeStats. last marks
// the route of the run's newest entry. failLast is true when the route's newest entry is a failed
// check, as E's graph() sets it, and only then does the label show its fail icon.
export interface RouteView { from: string; to: string; run?: string; approval: boolean; next: boolean; taken: number; failed: number; last: boolean; failLast: boolean }
export interface MemberView {
  name: string; agent: string; // the Team.members key, and Member.agent, else the name
  agentFile: boolean; program: Program; // RunRecord.agents[name].file is set, and its program
  model?: string; effort?: string; fresh: boolean; // the Member's, else the agent's, as loop.ts picks them
  avatar: Avatar; // new B1, RunRecord.agents[name].avatar, else pickAvatar(agent)
  state: MemberWord; // new, api.ts memberWord
  lit: boolean; // api.ts litOf
  now?: string; // api.ts liveLine, the old page's typing line as one string, E's "X is <now>"
  last?: string; // new, api.ts lastSaid, the member's last text in its transcript
  turns: number; // api.ts turnCount
  session?: string; branch?: string; // MemberState.sessionId, and MemberState.branch, else RunRecord.branch
  folder: string; // store.ts memberFolder
  setup: boolean; // RunRecord.setup, and the name is workflow.ts SETUP
  join: Join; // new B6
}

export type ThreadEntry = MessageEntry | FailedEntry | RefusedEntry | NoteEntry | HelperEntry;
export interface MessageEntry {
  kind: "brief" | "setup" | "message" | "question" | "approval" | "answer" | "approved" | "result"; // new, api.ts kindOf
  seq: number; seqs: number[]; // Message.seq of the first line, and of every line of a group (B3)
  from: string; to: string[]; // Message.from, and Message.to of every line of a group
  text: string; // Message.text. For approved, only the note.
  at: string; steered: boolean; // Message.at and steered
  read: boolean; // Message.read, true when every line is read
  everyone: boolean; // new, a group whose to holds every member but setup, drawn as E's one "everyone" chip
  check?: Check; // Message.command
}
export interface Check { command: string; code: number; output: string; ms: number } // store.ts CommandResult, command is its run
export interface FailedEntry { kind: "failed"; from: string; to: string; check: Check; at: string } // store.ts FailedCommand
export interface RefusedEntry { kind: "refused"; from: string; nobody: string; at: string } // store.ts Refused
export interface NoteEntry { kind: "note"; text: string; at: string } // store.ts Note, what sous itself says
export interface HelperEntry { kind: "helper"; helper: HelperRow; at: string } // RunRecord.helpers, at is the helper run's createdAt

// GET /api/workflows and /api/workflows/<name>?project=<dir>
export interface InputSpec { name: string; type?: string; required: boolean; default?: string; description?: string } // workflow.ts
export interface WorkflowRow {
  name: string; file: string; // workflow.ts parseWorkflow, Workflow.name, else the basename, and the path
  project?: Project; // new B4, the known project whose .sous/workflows holds it. None for <home>/workflows.
  description?: string; // new B2, Workflow.description
  members: MemberAvatar[]; // Workflow.team, avatars from the agent files (B1)
  problems: string[]; // parseWorkflow's problems. With any, the workflow has no team.
  warnings: string[]; // each member's agentProblems (B1), and a member with no agent file. The team stays.
  lastRun?: { id: string; status: RunStatus; at: string }; // new, the newest run of this file
}
export interface WorkflowMember extends MemberAvatar {
  agentFile: boolean; description?: string; // agents.ts resolveAgent found a file, and its description (B2)
  model?: string; effort?: string; fresh: boolean; // the Member's, else the agent file's
  setup: boolean; // the name is workflow.ts SETUP
  to: string[]; // the Member.to keys, with person and done
}
export interface WorkflowView extends WorkflowRow {
  members: WorkflowMember[];
  inputs: InputSpec[]; place: "worktree" | "folder"; copy: string[]; // the Workflow's
  brief: string; // Workflow.brief, with {{name}} left in
  team?: TeamGraph; // api.ts graphOf, every route and no counts. None when problems is not empty.
  runs: RunRow[]; // the last five runs of this file
  source: string; // the file's text, through redactKnownCredentials (decision 25)
}

// GET /api/agents and /api/agents/<name>?project=<dir>
export interface AgentRow {
  name: string; program: Program; file: string; // as agents.ts resolveAgent finds the file
  project?: Project; // new B4, none for the user folders
  description?: string; // new B2
  avatar: Avatar; // new B1
  model?: string; effort?: string; // ResolvedAgent
  usedBy: UsedBy[]; // new, workflows with a member whose agent is this one
}
export interface UsedBy { name: string; description?: string; project?: Project } // a workflow, as WorkflowRow names it
export interface AgentChip { name: string; avatar: Avatar; project?: Project } // an agent, as AgentRow names it
export interface AgentView extends AgentRow {
  tools?: { allow?: string[]; deny?: string[] }; // ResolvedAgent.tools
  skills?: string[]; // new B2, shown only, none when the file has no line
  mcpServers: string[]; // new B2, agents.ts serverNames, or the keys of Codex mcp_servers
  avatarLine?: string; // new B1, the line as the file writes it
  instructions?: string; // ResolvedAgent.instructions, through redactKnownCredentials
  problems: string[]; // new B1, agents.ts agentProblems
}

// GET /api/skills and /api/skills/<name>?project=<dir>, new, catalog.ts. name is the front
// matter's, else the folder's. program is claude for .claude/skills, codex for .agents/skills.
export interface SkillRow { name: string; description?: string; file: string; project?: Project; program: Program; usedBy: AgentChip[] }
export interface SkillView extends SkillRow { body: string } // body through redactKnownCredentials

// GET /api/mcp and /api/mcp/<name>, new, catalog.ts. kind is the type key, else stdio. address is
// the command and its args, or the url. address, env and headers come masked (section 4).
export interface McpConfig {
  program: Program; scope: "project" | "local" | "user"; project?: Project; file: string;
  kind: "stdio" | "http" | "sse"; address: string; env: Record<string, string>; headers: Record<string, string>;
}
export interface McpRow { name: string; configs: McpConfig[] } // in the order a program reads them
export interface McpView extends McpRow { usedBy: AgentChip[] } // agents whose mcpServers names it

// POST /runs, POST /runs/<id>/<act>, GET /api/join-apps
export type StartRequest = { project: string } & ( // project is a known project's dir (B5)
  | { size: "session"; prompt: string; agent?: string }
  | { size: "team"; agents: string[]; brief: string }
  | { size: "workflow"; workflow: string; inputs: Record<string, string> }
);
export interface TellRequest { text: string; member?: string; members?: string[] } // serve.ts actionOf, members new B3
export interface ApproveRequest { member?: string; note?: string } // serve.ts actionOf, note new B9
export type AppId = "paradev" | "terminal" | "iterm" | "ghostty";
export interface JoinApp { id: AppId; name: string } // new B6, command.ts joinApps
export interface JoinApps { apps: JoinApp[] }
export interface JoinRequest { member: string; app: AppId } // new B6, posted to /runs/<Join.run>/join
```

Live events have no type, since the page asks for the run again each second (decision 1).

**Member states.** `api.ts memberWord` gives E's eight states, the first that fits, with E's
icons, node styles and card texts (section 11). A member is joined when `MemberState.hold` has a
live pid, asking when an open question to the person is from it, and working when `running` or
`waits` is set. It is failed or stopped when it took the last turn of a run that failed, or that
stopped or was interrupted. It is not started with no turn, and done when the run ended or when it
is setup and has had its turn (decision 18). Any other member is idle. `api.ts holderOf` is E's
holder, the joined member, else the first working or asking one.

**Thread kinds.** `api.ts kindOf` walks the messages in seq order and tracks each member's open
questions to the person. Only `main.ts answer()` marks them read, and every send from the person
to a member calls it, so the person's message to a member closes that member's questions.

A brief has `Message.brief` set. A setup entry is from the setup member, drawn on the setup to
start route. A message to the person is a question, or an approval when `Message.approval` is set,
and opens a question of its sender. An answer is from the person to a member with an open question.
An approved entry is an answer to an open approval whose text is `Approved.`, alone or with a blank
line and a note. A result goes to `done`. Any other is a message. A group entry (B3) takes the kind
of its first line, and an entry is pending while `read` is false.

**Several open questions.** The box takes the oldest need by seq, unless the person picked another
on the "you" card. The strip and the "you" node show the count when there is more than one. The
"you" card lists each need with its member, its words and its action.

## 2. Routes

The page's routes are path routes in TanStack Router, written as code routes.

| Screen in PLAN.md | Route |
| --- | --- |
| Home | `/` |
| Start a run | `/start?size=session\|team\|workflow&workflow=<name>&project=<dir>` |
| Run, in each of its states | `/runs/$id`, with `?from=<a>&to=<b>` to filter by a route, or `?member=<name>` to filter by a member with the card closed |
| Run, a member's card | `/runs/$id/$member`, which opens the card and filters to the member |
| Workflow | `/workflows/$name?project=<dir>` |
| Agent | `/agents/$name?project=<dir>` |
| Skill | `/skills/$name?project=<dir>` |
| MCP server | `/mcp/$name` |

`?project` is the project's dir, URL-encoded, or `~` for the user's, and picks a row when two
places hold the same name. Every Build row links with it, and a link from a run or a workflow
carries the dir it runs in, which sous serve answers with that project's file, else the user's. A
typed URL without it shows the serve folder's file, else the user's, else the first other
project's by name.

**Selection.** A click on a member node goes to `/runs/$id/$member`, which opens its card and
filters the thread at once. A second click on it, Escape, the card's close button or a click on
the empty canvas goes to `/runs/$id`, which clears both. A route filter sets `?from&to`. On a
phone, the card's "See its messages" closes the sheet and goes to `/runs/$id?member=<name>`, which
keeps the member filter with no card. Each of these uses `replace: true`, so no filter adds a
history entry and Back leaves the run page. A link to `/runs/$id/$member` opens the card. The Join
menu opens only on a click of Join's "Open with" arrow.

The server answers these requests.

| Method and path | Body | Answer |
| --- | --- | --- |
| GET `/api/home` | | `Home` |
| GET `/api/runs/<id>` | | `Run`, or 404 `Missing` |
| GET `/api/<kind>` and `/api/<kind>/<name>?project=<dir>`, for workflows, agents, skills and mcp | | the kind's `Row[]` and `View` |
| GET `/api/join-apps` | | `JoinApps` |
| POST `/runs/<id>/tell` and `/runs/<id>/approve` | `TellRequest`, `ApproveRequest` | `Answer`, kept, with `members` and `note` new |
| POST `/runs/<id>/stop` and `/runs/<id>/resume` | `{}` | `Answer`, kept |
| POST `/runs/<id>/discard` | `{}` | `Answer`, new, the code of `sous discard` |
| POST `/runs/<id>/join` | `JoinRequest` | `Answer`, new B6 |
| POST `/runs` | `StartRequest` | `Answer` with `run`, new B5 |

**A POST** keeps today's checks in `serve.ts`, in today's order.

1. The Host check, else 403. `partsOf` splits the path, else 400.
2. A sent Origin must be the page's own, else 403.
3. The content type must match `^application\/json\b`, else 415 "A post sends JSON."
4. New. POST `/runs` is matched here. It reads the body with `bodyOf`, checks it with a new
   `startOf` and runs `startFromPage`. It names no run, so it skips steps 5 and 6.
5. The path must be `runs/<id>/<act>`, with an id that matches `NAME` and an act of tell, approve,
   stop, resume, discard or join, else 404. Discard and join are new.
6. `readRecord` must find the run, else 404.
7. `bodyOf` reads a JSON object of 1 MB at most, else 400. `actionOf` checks it, else 400.
8. `perform` runs the act. `statusOf` maps its code, 0 to 200, 2 to 400 and any other to 409.

**A GET**, after the Host check, goes in this order.

1. `/api/...` answers JSON from `api.ts` or `catalog.ts`. An unknown path answers 404 `Missing`.
2. `/assets/<file>` answers a file from the view folder's `assets/`. The name must match
   `^[\w.-]+$` and hold no `..`. A `TYPES` map gives its type. js is `text/javascript;
   charset=utf-8`, css `text/css; charset=utf-8`, woff2 `font/woff2`, woff `font/woff`, svg
   `image/svg+xml`, png `image/png` and json `application/json`. Any other ending answers 404.
3. A file at the top of the view folder, such as `favicon.svg`, answers by its exact name.
4. `/favicon.ico` answers 204. Since stage 7, `/page.css` and `/page.js` answer as step 5 does.
5. Any other GET answers `index.html`, and the page itself shows "No such run".
6. When no view folder has an `index.html`, step 5 answers 503 "The page is not built. Run pnpm
   build."

Steps 2 and 3 answer through a new `file(response, type, body: Buffer, cache)`, since `reply()`
sends a string. It writes `{ ...HEADERS, "content-type": type, "cache-control": cache }`, so the
cache line replaces the `no-store` of `HEADERS`. Vite puts a hash in each asset name, so step 2
sends `public, max-age=31536000, immutable`. Steps 3 and 5 send `no-store`. Every answer keeps the
CSP, nosniff, DENY and no-referrer of `HEADERS`.

**CSP and Vite.** The CSP stays as it is. Vite builds with `base: "/"`,
`build.assetsInlineLimit: 0` so no font becomes a `data:` URL, and
`build.modulePreload.polyfill: false`, so `index.html` holds no inline script or style. The
fontsource CSS names a woff2 and a woff file for each face, and both land in `assets/`. React's
`style` props write through the CSSOM, which `style-src 'self'` allows.

**The old page beside the new one.** Until stage 7, `sous serve --new-page` served the new page,
and the old page stayed the default. Stage 7 removed the old page, its transcript page and the
flag, so `sous serve` serves only the new page and `--new-page` is an unknown flag.

## 3. Backend changes

**B1. The avatar line.**
- New `avatar.ts`, pure, imports the avatar types from the contract. It holds `SHAPES` in E's
  order (circle, square, hex, blob, drop), `PICKED` with E's seven colors (sage, lavender, teal,
  rose, olive, sand, slate), and `COLORS`, which adds stone. `pickAvatar(name)` is E's
  `pickAvatar`, with the same hash. `readAvatar(value, name)` gives `{ avatar, problem? }`. A
  missing key is picked from the name. A wrong value is a problem, and that key is picked.
  `avatar.picked` marks each picked key.
- `agents.ts readClaudeAgent` reads `avatar: { shape, color }` from the front matter, and
  `readCodexAgent` reads `avatar = { shape = "x", color = "y" }`. `readAvatar`'s avatar goes on
  `ResolvedAgent.avatar` for every file, picked keys included. New `agentProblems(file)` gives the
  problem to `check` and the catalog.
- `store.ts ResolvedAgent` gains `avatar?: Avatar`. `run.json` keeps `agents`, so a run shows the
  avatar it started with, and a half-bad line, such as a good shape and a wrong color, shows the
  same on the run and on the agent page. A run from before this change has no field, and `api.ts`
  uses `pickAvatar(agent)` (decision 6). `loop.ts` picks agent fields by name, so a session does
  not change.
- `main.ts check` adds each member's agent file problems to a workflow's check. A name with no
  workflow but an agent file checks that agent (decision 7).

**B2. The skills line and descriptions, shown only.** `catalog.ts` reads `skills` (a list) and
`description` from a Claude agent's front matter and a Codex TOML. They do not go on
`ResolvedAgent`, so a session loads skills as now. `agents.ts` exports `serverNames` and
`splitFrontmatter` for the catalog. `workflow.ts parseWorkflow` keeps `description` on `Workflow`,
which `TOP_KEYS` allows today and drops.

**B3. Several members per tell.**
- `store.ts Message` and its line gain `group?: number`, which `appendMessage` takes in `extra`.
  `readMessages` spreads each line, so the field comes through.
- `main.ts send` takes a list of targets. Inside one `locked()` it refuses a done run, appends the
  first line with no group and each other line with `group` set to the first line's `seq`, appends
  the brief once when start is a target, calls `answer` for each target, and calls `startWorker`
  once. One target writes the same line as today.
- `main.ts tell` reads `sous tell <run> a,b "<message>"`. A comma is safe since `NAME` has none.
  `tellRun` checks each name. `serve.ts actionOf` lets tell take `members` or `member`. The page
  sends @everyone as every member except setup.
- `api.ts threadOf` merges the lines whose `group` is a `seq` into that entry, with every `to`.

**B4. Projects.** `api.ts knownProjects(home, here, records)` gives the serve folder first, then
each distinct `RunRecord.projectDir` of the top runs, and each project with an entry in
`schedule-state.json` (schedules decision 71), that still exists on disk, sorted by name. That dir
is the folder `findWorkflow` and `resolveAgent` read, so the catalog and Start use it as it is.
`projectOf(dir)` names a project by the basename of `place.ts topOf(dir)`, or of the dir outside
git. `api.ts` keeps each `topOf` answer for the life of the process, since the page asks each
second, and checks that a folder exists with `place.ts isFolder`. The sidebar groups runs by
`project.dir` and shows `project.name`, so two folders with the same name stay apart.

**B5. Start in three sizes, in a known project.**
- `serve.ts` takes POST `/runs`. `serve()` takes the full `HomePaths` and `{ port, open, cwd,
  view? }`, and `main.ts command` passes `process.cwd()` as `cwd`.
- `main.ts startFromPage(home, request, projects)` refuses a `project` that is no known project's
  dir. A workflow start refuses a name that `findWorkflow(name, project, home.workflows)` does not
  find, with "No workflow <name> in <project> or in <home>/workflows." Without that, `teamOf`
  would start a session whose prompt is the name.
- It builds a `Parsed` and calls `startRun(home, parsed, project)`. Session sets `flags.team` to
  the agent, or to `agent` when none is picked, so a prompt is never read as a workflow name.
  `teamOfNames(["agent"])` equals `promptTeam()`. Team sets `flags.team` to the names joined by
  commas and the brief as the positional. Workflow sets the name as the positional and `inputs`.
- The answer is `Started run <id>.` with `run` set, and the page opens `/runs/<id>`.

**B6. Join.**
- `show.ts joinRefusal(run, record, member)` gives `Join.can` and `why`, and `joinFromPage` refuses
  with it before the app opens. `can` is false only when the member does not exist, the run is
  done, the member has no session yet, or a live join already holds it (`MemberState.hold` with a
  live pid). A working member can be joined, since `sous join` sets the hold and waits for the
  turn to end (`main.ts joinRun`, `waitForSession`). So Join is enabled in every state but not
  started, as in E.
- `joinRun` keeps its own checks, its `endLeftovers` for an interrupted run and its locked hold
  check. The app runs `sous join`, so those checks still decide, and a race shows their refusal in
  the app.
- A helper joins by `Join.run`, the helper run's id, which `oneRun` finds since helper runs sit in
  the same runs folder, and `Join.member`, that run's `team.start`.
- `command.ts joinApps()` lists the apps found. Terminal is
  `/System/Applications/Utilities/Terminal.app`. iTerm and Ghostty are in `/Applications` or in
  `~/Applications`, from `home.ts userHome`. paradev is on `PATH` or at `~/.paradev/bin/paradev`.
  A pure `foundApps(exists, home, path)` holds these rules.
- `command.ts openIn(app, folder, line)` opens the app. For paradev it finds the project whose
  folder in `projects list --local --json` is the main checkout of `<folder>`, or `<folder>`
  itself outside git. It runs `worktrees open --project <id> --path <folder> --json` and reads
  `workspace.id` from what it prints, then runs `terminals create --workspace <id> --local
  --command "<line>" --cwd <folder> --quiet` (decision 170). Terminal and iTerm run `osascript`,
  which types `cd '<folder>' && <line>` into a new window. Ghostty runs `open -na Ghostty --args
  --working-directory=<folder> -e /bin/sh -c <line>`. The lead tries each with the real app once,
  at the end.
- `line` is `SOUS_HOME='<home>' '<node>' <node options> '<cli.js>' join <run> <member>`, with
  `process.execPath`, `process.execArgv` and the path of `dist/cli.js` (decision 16), as
  `runs.ts startWorker` builds its spawn. "Copy command" is always `sous join <run> <member>`.
- With `SOUS_JOIN_LOG=<file>` set, as in tests, `joinApps` lists all four, and `openIn` appends
  `{ app, folder, line }` to the file as a JSON line and opens nothing.

**B7. Live updates.** No server change. Each GET reads the run files again, and the page polls
(decision 1).

**B8. The API.** New `api.ts` builds `Home`, `RunRow` and `Run` from the run store. It keeps its own
text and number versions of the old `page.ts`'s HTML helpers. Stage 7 removed `page.ts`.
`turnCount` (a number) is a pure copy. `titleOf` and `toolSummary` started as copies, and
stage 6 changed both: a title is the workflow's name and first input or the brief's first
sentence, and a tool reads as E's words, such as "reading <file>". These read the run store:
`rowWhat` (`openQuestions`), `groupOf` (`helpersOf`, `needsYou`, `readRecord`), `liveLine`
(`readTranscript`), `liveLines` (`readMembers`), `litOf` (`readMembers`, `openQuestions`,
`readMessages`) and `asks`. New are `memberWord`, `holderOf`, `kindOf`, `routeStats`, `lastSaid`
(`readTranscript`), `graphOf` and `knownProjects`. `PageAction` gains `members`, `note`, `start`,
`join` and `discard`, and `main.ts pageAction` runs `discard` through `command`.

**B9. Approve with a note.**
- `main.ts approve` reads `--note <text>` with `parseArgs(args, { note: true })`. With no note, or
  a blank one, it sends `Approved.` as today. Otherwise it sends `Approved.`, a blank line and the
  trimmed note. `sous help` names the option.
- That text is the member's next prompt exactly, as for any message from the person, and the
  turn's note says "The message below is from person." (`words.ts turnPrompt`).
- `serve.ts actionOf` takes `note`, and `pageAction` passes it as `--note`.
- Send back is a `TellRequest` with the note as `text` and the asker as `member`. The page refuses
  an empty note before it posts. Home's needs cards send the same two requests as the box.

## 4. Catalog sources

New `catalog.ts` reads the files on each GET, for each known project (B4) and for the user. It
touches the machine, so it gets a TOUCHES_MACHINE row. A project row names it in `project`. A user
row has none, and the page shows "every project".

| Kind | Each known project | User | Comes from |
| --- | --- | --- | --- |
| Workflows | `.sous/workflows/*.md` | `<home>/workflows/*.md` | `workflow.ts parseWorkflow`, in `findWorkflow`'s order |
| Agents | `.claude/agents/*.md`, `.codex/agents/*.toml` | the Claude login folder's `agents`, `~/.claude/agents`, `~/.codex/agents` | `agents.ts resolveAgent`'s folders and order. The first file of a name in a place wins. |
| Skills | `.claude/skills/*/SKILL.md`, `.agents/skills/*/SKILL.md` | `createHarness(x).places().skills` for claude and codex | the old `skills.ts` folder list, without rulesync |
| MCP | `.mcp.json` (project), the Claude config's `projects[<dir>].mcpServers` (local), `.codex/config.toml` | the Claude config's `mcpServers`, the Codex `config.toml`'s `mcp_servers` | the old `mcpSources`, without rulesync |

- `places()` in `harnesses/src/types.ts` gains `mcp: string`, the Claude config file or the Codex
  `config.toml`, set by `claudePlaces` and `codexPlaces`. The architecture test allows the config
  folder variables only in the harnesses, so `catalog.ts` names neither, even in a comment.
- New `redact.ts`, pure, is the old engine's `redact.ts` from `a3294b40^`, with `redactText` and
  `redactKnownCredentials`. `redactText` hides only signed dotted tokens, the ones that start with
  `eyJ`, so a host of three parts shows (decision 25). `catalog.ts` ports the old `catalog/mcp.ts` masking whole. `hide` runs
  `redactText` on each part outside a `${VAR}` and writes `••••` for `[REDACTED]`. `hideUrl` also
  hides a url's user, password and query values. `hideArgs` hides the arg after a flag that
  `SECRET_FLAG` matches, such as `--token`, in `args` and in a `command` written as a list. `maskValue` shows an env or header value that only
  names variables as written, and any other as `••••`, plus its last 4 characters when it has 16
  or more. Every string of an MCP entry goes through them.
- A workflow's source, an agent's instructions and a skill's body go through
  `redactKnownCredentials` (decision 25).
- A project workflow's member uses that project's agent of its name, else the user agent, as
  `resolveAgent` picks with the project as its folder. A user workflow uses the user agent. A
  skill is used by each agent whose skills line names it, and an MCP server by each agent whose
  `mcpServers` names it.
- `WorkflowView.team` adds setup with `workflow.ts addSetup`, as `runs.ts launchRun` does, when the
  place is worktree and the project, or the serve folder for a user workflow, has a setup agent.
- No source holds an MCP server's tools. The list shows the first config's `kind` and masked
  `address` where E shows a tool count, and the server page has no Tools row (decision 12).

## 5. Components and files

```
packages/view/
  package.json  index.html  vite.config.ts  tsconfig.json  tsconfig.node.json  public/favicon.svg
  scripts/check-tokens.mjs
  src/
    main.tsx              fonts, styles, QueryClient, CSPProvider, Toast.Provider, RouterProvider
    router.tsx            the routes of section 2
    api/contract.ts  client.ts  queries.ts
    styles/tokens.css  style.css  flow.css
    shell/shell.tsx  topbar.tsx  sidebar.tsx  run-groups.ts  prefs.ts
    pages/home.tsx  needs-card.tsx  start.tsx  run.tsx  run-head.tsx  solo-card.tsx  workflow.tsx
          agent.tsx  avatar-block.tsx  skill.tsx  mcp.tsx  not-found.tsx
    graph/layout.ts  center.ts  team-graph.tsx  member-node.tsx  route-edge.tsx  strip.tsx
    chat/pane.tsx  thread.tsx  entry.tsx  filter-bar.tsx  box.tsx  mention.tsx  recipients.ts
    member/card.tsx  end-card.tsx  helper-card.tsx  join.tsx
    ui/avatar.tsx  icons.tsx  markdown.tsx  toast.tsx  copy.tsx  relative-time.tsx  use-media.ts
       panel.ts  hint.tsx
    storage.ts  theme.ts  visible.ts  format.ts
  test/setup.ts  test/*.test.tsx
```

| Part | Files | Library |
| --- | --- | --- |
| Routes, search filters | `router.tsx` | `@tanstack/react-router` 1.170.46, code routes |
| Data, polling, sends | `api/client.ts`, `api/queries.ts` | `@tanstack/react-query` 5.108.2 |
| Sidebar switch and group by | `shell/sidebar.tsx` | Base UI ToggleGroup, and Collapsible for groups |
| Sidebar on a phone | `shell/shell.tsx`, `shell/topbar.tsx` | Base UI Drawer from the left |
| Team graph | `graph/team-graph.tsx`, `member-node.tsx`, `route-edge.tsx` | `@xyflow/react` 13.0.2, custom nodes and edges |
| Layout | `graph/layout.ts` | none, a port of E's `graph()` (decision 49) |
| Peek strip, chat fold | `graph/strip.tsx`, `chat/pane.tsx` | none, E's CSS |
| Thread, hover, filters | `chat/thread.tsx`, `entry.tsx`, `filter-bar.tsx` | `react-markdown` 10.1.0, `remark-gfm` 4.0.1 |
| The box and @ list | `chat/box.tsx`, `chat/mention.tsx` | `cmdk` 1.1.1 inside a Base UI Popover |
| Member, end and helper cards | `member/*.tsx` | Base UI Popover above 760 wide, Base UI Drawer at 760 or less |
| Join split button | `member/join.tsx` | Base UI Menu |
| Toasts | `ui/toast.tsx` | Base UI Toast |
| Discard confirm, phone tabs | `pages/run-head.tsx`, `pages/run.tsx` | Base UI AlertDialog and Tabs |
| Start | `pages/start.tsx` | Base UI ToggleGroup, Select, and Combobox for agent chips |
| Disabled actions, swatches | `ui/hint.tsx` | Base UI Tooltip |
| Avatars, icons | `ui/avatar.tsx`, `ui/icons.tsx` | none, E's SVG |
| Fonts | `main.tsx` | `@fontsource/ibm-plex-sans` and `-mono` `latin-400.css` and `latin-500.css`, `@fontsource-variable/newsreader/opsz.css`, all 5.3.0 |

React and React DOM are 19.3.1, Vite 8.3.8, `@vitejs/plugin-react` 6.3.0, `@base-ui/react` 1.9.0,
and `@types/react` and `@types/react-dom` 19.3.0. Each is pinned exactly, was published before
2026-11-21, and runs on Node 24.2.0 and on CI's Node 24. No `engines` field changes.

**Styles.** `tokens.css` is `mocks/shared/tokens.css` without its Google Fonts note, plus E's own
tokens from E's `:root` and dark blocks. These are `--band`, `--side-w`, `--pane-w`, the eight
`--av-*` colors and `--av-fg`, each in the light block, the `prefers-color-scheme` dark block and
the `[data-theme="dark"]` block. E's raw colors become tokens too, `--shadow-raised`
(`rgba(20, 16, 14, 0.1)`), `--shadow-pop` (0.14), `--shadow-menu` (0.12) and `--scrim` (0.28).
`style.css` is E's `style.css` with those values replaced by tokens, and Base UI parts styled by
their `data-` attributes. `flow.css` sets React Flow's look over `@xyflow/react/base.css`, which
`main.tsx` imports as a file. No code adds a `<style>` tag. `main.tsx` wraps the app in
`CSPProvider` with `disableStyleElements`, and `style.css` covers what Base UI's ScrollArea and
Select tags did. `check-tokens.mjs` keeps its rule against a raw color outside `tokens.css` and
drops its Tailwind rules.

**The graph.** `team-graph.tsx` draws the graph at zoom 1 and its natural size inside `#canvas`, a
div that scrolls natively as E's does.
- `layout.ts layoutTeam(team, labels, helpers)` draws the depth-1 helpers and returns node boxes, edge paths, label boxes, and the
  graph's width and height in pixels. React Flow gets that size as its style, with
  `defaultViewport={{ x: 0, y: 0, zoom: 1 }}`, `minZoom={1}`, `maxZoom={1}`, and `panOnDrag`,
  `panOnScroll`, `zoomOnScroll`, `zoomOnPinch` and `zoomOnDoubleClick` false.
  `preventScrolling={false}` lets the wheel scroll the canvas. `autoPanOnNodeFocus`,
  `nodesDraggable`, `nodesConnectable`, `nodesFocusable` and `elementsSelectable` are false, and
  there is no `fitView`.
- The layout runs again when the team changes or when a label's text, count or `failLast`
  changes, since E's `labelWidth` sets the lanes. Its cache key is the routes with their labels,
  counts and `failLast`. A label shows its fail icon and gets its 20 extra px only when `failLast`
  is true.
- After a run's first layout, `center.ts centerGraph(canvas)` scrolls the canvas once so the lit
  node, else the asking node, sits in its middle, as E's `centerGraph` does. It scrolls nothing
  when an element in the canvas already has the focus (decision 167).
- A node renders a `<button>`, so each node is one tab stop.
- A route with no label is a focusable edge, with `focusable: true`, `ariaLabel: "Route a to b"`,
  and a `domAttributes.onKeyDown` that filters by the route on Enter or Space. A labeled route
  draws its label as a `<button aria-label="Route a to b">` in `EdgeLabelRenderer`, and its edge
  has `focusable: false`, so each route is one tab stop.

**Panels.** No panel scrolls or moves the page. `ui/panel.ts focusQuiet` is the function each panel
gives Base UI as `initialFocus` and `finalFocus`. It finds the target, the panel's first control or
the element that opened it, calls `.focus({ preventScroll: true })` on it, and returns false so
Base UI moves no focus.

| Panel | Base UI part | Settings |
| --- | --- | --- |
| Member, end and helper cards, above 760 wide | Popover | `Root modal={false}`. `Positioner` anchored to the node, `side="right"`, `align="start"`, `sideOffset={12}`, `collisionBoundary` the `#canvas-wrap` element, `collisionPadding={8}`, `collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "end" }}`, `sticky`, `positionMethod="fixed"`. `Popup` has `max-height: var(--available-height)` and scrolls (decision 171). `Popup` focus is `focusQuiet` |
| Join menu | Menu | `Root modal={false}`. `Positioner side="bottom" align="end"`, the same boundary and padding, `collisionAvoidance={{ side: "flip" }}`, so it opens upward near the bottom. `Popup` focus is `focusQuiet` |
| The @ list | Popover | `Root modal={false}`, anchored to the textarea, `Popup initialFocus={false} finalFocus={false}`, so focus stays in the box |
| Cards at 760 wide or less | Drawer | `swipeDirection="down"`, `Popup` focus is `focusQuiet` |
| Sidebar at 760 wide or less | Drawer | `swipeDirection="left"`, `Drawer.Backdrop` as the scrim, `Popup` focus is `focusQuiet` |
| Discard confirm | AlertDialog | `Popup` focus is `focusQuiet` |
| Hints | Tooltip | takes no focus |

A browser check opens each panel and compares `window.scrollX` and `scrollY`, and the
`scrollLeft` and `scrollTop` of `main` and `#canvas`, before and after (section 7).

**Hover.** The run page keeps the hovered route, or the hovered members, in one React state.
`entry.tsx` sets it on hover and focus of a row, the route for a row with one, else the row's
members, as for a helper's start or an approved line. `route-edge.tsx` lights the arrow and its
label, and `member-node.tsx` lights both members of the route, or the row's members.

**The box** has three modes, plus the session box.
- Question mode answers the need it holds with `TellRequest { text, member: asker }`.
- Approval mode approves with `ApproveRequest { member, note }`, the box's text as the optional
  note. Send back posts `TellRequest { text: note, member }`. With no note it posts nothing and
  sets E's placeholder.
- Message mode sends to the chips in one POST with `members`. @ opens the cmdk list, and each pick
  becomes a chip. Focus stays in the textarea. While the list is open, the box handles ArrowUp,
  ArrowDown, Enter, Tab and Escape itself and drives cmdk's controlled `value`, with
  `shouldFilter={false}` and the box's own prefix filter.
- In a session the box has no @ list, no removable chip and no "Write to someone else". Its hint is
  "⌘Enter sends."

**Toasts and posts.** `ui/toast.tsx` shows these texts, word for word. "Command copied" after
Copy command, which also closes the Join menu. E's "Copied" label swap is not kept. "Branch name
copied" after the copy button by the run head's branch. "Sent to everyone" after a send to
@everyone. No other send shows a toast. A POST whose `Answer.code` is not 0 shows its `err` as a
toast. While a POST is out, its button is disabled. After it, the page invalidates the run query.

**Prefs.** `shell/prefs.ts` keeps five values in localStorage through `storage.ts`, whose every
read and write sits in a try and catch, so a private window keeps them for the visit only. They
are `sous.groupBy` (project or status), `sous.folded` (a JSON list of folded groups),
`sous.lastRun` and `sous.lastBuild` (the last path of each mode, for the sidebar switch), and
`sous.joinApp` (the last Join app, for the split button and its "last used ✓" mark).

**Phone.** At 760 wide or less, the topbar's menu button opens the sidebar Drawer, and a
navigation closes it. A run shows its Tabs, and cards open as a Drawer from the bottom.

**Disabled actions.** E's Edit and New agent are buttons with `aria-disabled="true"` inside
`ui/hint.tsx`, a Base UI Tooltip with E's title (decision 28). The avatar swatches use the same
hint and show E's 7 colors, the ones a pick uses. Stone is for setup, and the line accepts all 8.
When `Join.can` is false, the Join button is `aria-disabled` in the same Tooltip, which shows
`Join.why`.

## 6. What comes back from `a3294b40^`

| Old file | Choice | Why |
| --- | --- | --- |
| view `tsconfig.json` | keep | `allowImportingTsExtensions`, which the unused-export check needs |
| view `tsconfig.node.json` | adapt | `include` holds only `vite.config.ts`, since `playwright.config.ts` and `e2e/` go. `types: ["node"]` comes from view's own `@types/node` 22.20.0 devDependency |
| view `vite.config.ts`, `index.html`, `public/favicon.svg` | adapt | `base: "/"`, no inlined assets, no Tailwind, a dev proxy, no inline script |
| view `package.json` | adapt | the libraries of section 5. @ui-sdk, lucide, shiki, Tailwind and react-virtual go |
| `src/storage.ts`, `theme.ts`, `visible.ts`, `ui/use-media.ts` | keep | they import nothing that goes. `visible.ts` shows hidden characters in a member's text |
| `src/format.ts` | keep | minus `formatTokens`, `formatCost` and any other export nothing calls |
| `src/main.tsx`, `router.tsx`, `api/client.ts`, `queries.ts`, `send.ts`, `ui/markdown.tsx`, `relative-time.tsx`, `copy.tsx`, `shell/prefs.ts`, `lists/run-groups.ts` | rewrite, with the old file as a reference | each imports a file this table drops. The font imports, react-markdown with remark-gfm, the fetch errors, and the grouping and folding carry over |
| `src/api/contract.ts`, `live.ts`, `seen-from.ts`, `src/graph/` | drop | the old engine's data, its event stream and its steps model |
| the rest of `src/shell/`, `src/ui/` and `lists/`, `kit/`, `plan/`, `pages/`, `start/`, `styles/`, `motion.ts`, `status.ts`, `sections.ts` | drop | built on @ui-sdk, shiki or lucide, or for the old rail and list column |
| `scripts/check-tokens.mjs` | adapt | the new `src/styles` without Tailwind rules |
| `scripts/shot.mjs` | drop | cli's `screens.test.ts` takes the shots, since playwright resolves only from `packages/cli` |
| `e2e/`, `playwright.config.ts`, `test/helpers/run-page.tsx` | drop | browser stories move to `packages/cli/test/browser` |
| `test/setup.ts` | adapt | jest-dom, plus stubs for ResizeObserver and `scrollIntoView` |
| view `DESIGN.md`, `PRODUCT.md`, `README.md` | drop | PLAN.md and this file replace them |
| cli `src/serve/server.ts` | adapt | `viewFolder`, `TYPES` and the immutable cache move into `serve.ts`. The token cookie goes |
| cli `src/serve/live.ts`, `call.ts`, `errors.ts`, `routes.ts`, `runs.ts`, `workflows.ts`, `catalog.ts` | drop | built on the old engine's calls and events. Polling replaces `live.ts` |
| engine `src/redact.ts` | keep | pure, as cli `redact.ts` |
| engine `catalog/mcp.ts` | adapt | its masking whole, on `redact.ts`. rulesync and the tool counts go |
| engine `catalog/skills.ts`, `files.ts`, `used-by.ts`, `agent-page.ts` | adapt | the folder lists without rulesync, and usedBy on today's team model |
| engine `catalog/types.ts` | drop | `contract.ts` replaces it |
| cli `scripts/pack.mjs` | adapt | the view copy of section 9 |

## 7. Tests

**View tests** live in `packages/view/test/*.test.tsx`. vitest 5.1.1 runs them on jsdom 29.1.1, with
`@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `@testing-library/user-event`
14.6.13 and `@testing-library/jest-dom` 8.0.0. jsdom 30 and later need Node 24.15. The test script
is `node ../../test/with-temp-home.mjs vitest run && node scripts/check-tokens.mjs`. They cover the
layout's order and lanes, the thread's merge and kinds, the box's modes, the @ list by keyboard
and mouse, run-groups, prefs with a localStorage that throws, and HTML and `javascript:` links in
an agent's Markdown showing as text.

**cli unit tests** run under node:test in `packages/cli/test`, as today.

| File | What it checks |
| --- | --- |
| `avatar.test.ts` | a table of names and the avatar E's `pickAvatar` gives each, and `readAvatar`'s problems and picked keys |
| `agent-avatar.test.ts` | the line in a Claude file and a Codex file, the stored avatar on a run, and `sous check` naming a bad line |
| `tell-many.test.ts` | `sous tell <run> a,b` writes the group, starts one worker and makes one thread entry |
| `approve-note.test.ts` | `sous approve --note` sends `Approved.`, a blank line and the note, and the member's next prompt is that text |
| `api.test.ts` | `Home` and `Run` from fixture runs, with known projects, size, needs, holder, the eight member states, the thread kinds and route counts |
| `serve-page.test.ts` | assets with their types and cache, woff and woff2, the index fallback, a refused `..`, the 503 page, the CSP on every answer, the POST order, `/api` 404s, a plain `sous serve`, and the old page's addresses answering `index.html`. It calls `serve()` in the test process with a temporary `view` folder |
| `catalog.test.ts` | each source folder in two projects and the user scope, which file wins, masking, redaction and usedBy |
| `redact.test.ts` | the old engine's redaction cases |
| `join-page.test.ts` | the `SOUS_JOIN_LOG` lines, the app list, a helper's join and the refusals |
| `start-page.test.ts` | the three sizes started through POST `/runs` in a chosen project on the fake program, and the refusals |
| `home-folder.test.ts` | GET `/api/home` names `userHome`, the HOME sous serve runs with, and every path field keeps its whole path |
| `page-actions.test.ts` | the old page's action stories on the JSON: story 15, the live line, story 5's page half, Approve and Send back with a late approve's 409, Stop and Resume, a member waiting while its helper runs, and bad paths |

**Browser stories** live in `packages/cli/test/browser/*.test.ts`. They use the playwright library's
`chromium.launch()` under node:test, with `@axe-core/playwright` (decision 20).

| File | Gates | Checks |
| --- | --- | --- |
| `screens.test.ts` | 1 | a shot of every screen of `test/helpers/screens.ts` at 1440x900 and 375x812, light and dark, into a temporary folder. When SOUS_PROOF_DIR names a folder, such as `docs/proof/view/`, it also shoots E's screens and writes both with `screens.md` there. The screen of a member's card with the Join menu opens `/runs/r-7k2m/reviewer` and clicks Join's "Open with" arrow |
| `run-page.test.ts` | 2, 3, 4, 5 | the graph as base, fold and rail, the strip and its count, avatars and chips, hover lighting, filters by click and by Enter on an edge, Show all, Back after a filter, the box's modes, the @ list by mouse and keys, a send to several, approve with a note, send back, the card on `/runs/r-7k2m/reviewer` and its Join menu reached by clicking the "Open with" arrow, Copy command and its "Command copied" toast |
| `panels.test.ts` | 2 | each panel of section 5 opens with the window, `main` and `#canvas` scroll unchanged |
| `home-sidebar.test.ts` | 6, 10 | Run and Build, group by, folds kept after a reload, needs cards, and a Start of each size in a chosen project that opens its page |
| `build-pages.test.ts` | 7, 8 | the workflow, agent, skill and MCP pages, the disabled hints, a half-bad avatar line shown the same on the agent page and on a run, and `sous check` naming it |
| `live.test.ts` | 9 | a message, a status change and a typing line each show within two seconds |
| `phone.test.ts` | 11 | the run tabs and where each opens, the thread at its foot, the sidebar drawer, the card sheet opened by a node and closed by Escape, the workflow page's tabs |
| `width.test.ts` | 11 | no sideways scroll on any screen at 375 in either theme |
| `message-text.test.ts` | 1 | a message's Markdown sits as E's pre-wrap text: a heading at the text's size in bold, one empty line only where the text has a blank line, no space under a list, a list's first line at the paragraph's left edge, and a pending draft as written |
| `home-paths.test.ts` | 1, 11 | a path under HOME reads "~/...": r-2b7e's Works in on one line at 375 and 1440, the workflow page's file wrapping inside 375, and Start's fields stacked full width |
| `a11y.test.ts`, `a11y-keys.test.ts` | 12 | axe on every screen in both themes, keyboard paths, visible focus |

Gate 13 is these files running in `pnpm test` and in CI.

- `test/helpers/fixture-home.ts` makes E's three projects, `billing-api`, `web` and `sous`, as git
  folders with one commit in the temp dir. Each holds E's project files, such as
  `implement-ticket.md` in billing-api's `.sous/workflows`, and `release-notes.md`, `writer.md`,
  the release-notes skill and the slack `.mcp.json` in web. The temp HOME and the temp Claude
  config hold E's user files, the triage workflow, the implementer, reviewer and verifier agents,
  the Codex fixer, the user skills, and linear and github. The runs are E's, with E's ids, and each
  `projectDir` is its project's folder. A running run and a held member use `process.pid`, so
  `alive()` holds while the test runs.
- `test/helpers/live-fixture.ts liveRun(world, id)` changes a running run while the page is open.
  `say(from, to, text)` appends a message with `store.ts appendMessage`, `setStatus(status)`
  changes the record with `updateRecord`, and `typing(member, text)` sets the member running with
  `updateMember` and appends a transcript line with `appendTranscript`, which `liveLine` reads.
- `test/helpers/browser.ts` opens a page at 1440x900 or 375x812, light or dark. It fails a story on
  a CSP violation in the console, and runs axe, failing on a serious or critical issue.
- `serve(args: string[] = [])` in both `test/helpers/world.ts` and `test/live/world.ts` adds `args`
  after `serve --no-open --port 0`, so stories start `sous serve` with the world's fake programs.
- `test/with-temp-home.mjs` sets `PLAYWRIGHT_BROWSERS_PATH`, when it is unset, to the real home's
  browser cache. That is `~/Library/Caches/ms-playwright` on macOS, and `ms-playwright` in
  `$XDG_CACHE_HOME` or `~/.cache` on Linux. Tests only read there.
- `ci.yml` and `release.yml` run `pnpm --filter @sous-run/cli exec playwright install --with-deps
  chromium` after `pnpm install` and before `pnpm test`.
- With no Chromium, a story fails and names that command (decision 14).

**The live story** goes in `test/live/stories.test.ts` behind `SOUS_LIVE`, on Haiku at low effort.
A workflow's member asks the person. The story opens the page, folds the thread, opens the box from
the strip and answers there, then waits for the run to end with the answer and checks the thread
and the member's two turns.

cli's devDependencies gain `@sous-run/view` `workspace:*`, `playwright` 1.65.1 and
`@axe-core/playwright` 4.14.0.

## 8. Architecture test rows

These are the exact changes to `test/architecture.test.mjs`. Each is a commit of its own, before the
code that needs it. Between a table commit and its code commit the test is red, so the branch is
pushed only after the code commit.

Commit 1 comes before the skeleton of stage 2.

```js
const PACKAGES = ["cli", "harnesses", "view"];

// cli imports only view's types, from view's contract.
const MAY_IMPORT = {
  cli: { ours: ["harnesses", "view"], outside: ["yaml", "smol-toml"] },
  harnesses: { ours: [], outside: ["@anthropic-ai/claude-agent-sdk", "typebox", "yaml", "smol-toml"] },
  view: {
    ours: [],
    outside: [
      "react", "react-dom", "@tanstack/react-router", "@tanstack/react-query", "@base-ui/react",
      "@xyflow/react", "cmdk", "react-markdown", "remark-gfm",
      "@fontsource/ibm-plex-sans", "@fontsource/ibm-plex-mono", "@fontsource-variable/newsreader",
    ],
  },
};
```

`CALLERS` stays `{ harnesses: "cli" }` (decision 13). Commit 2 comes before `catalog.ts` and adds
the line `"packages/cli/src/catalog.ts",` to `TOUCHES_MACHINE`. No `HOMES` row changes, since
`catalog.ts` and `command.ts` take the home from `home.ts userHome` and the config files from
`places()`. The code commits follow the rest of the test.
- view's package name is `@sous-run/view`, and its test script runs `../../test/with-temp-home.mjs`.
- View imports name their `.ts` or `.tsx` file, so the unused-export check resolves them.
- view's `dependencies` are only the `outside` names. Vite, vitest, the test tools and the type
  packages are devDependencies.
- The Inside table of `packages/cli/README.md` gains `src/api.ts`, `src/catalog.ts`,
  `src/avatar.ts` and `src/redact.ts`.

## 9. Build order

- view is `private` and not in `scripts/release.mjs`'s `PUBLISHED`. Its `exports` are
  `{ ".": { "types": "./src/api/contract.ts" }, "./package.json": "./package.json" }`. Its scripts
  are `build: vite build`, `typecheck: tsc -p tsconfig.json && tsc -p tsconfig.node.json` and the
  test script of section 7.
- cli lists `@sous-run/view` in `devDependencies`, so `pnpm -r run build` builds view first. cli's
  `tsc -b` reads the contract through the type import, as the old cli did with the same tsconfig.
- `serve.ts viewFolder()` takes the first folder with an `index.html`. The test option `view`, when
  given, is the only folder checked, so a test can see the 503 on a built repository. Without it,
  `<cli>/view` (the packed copy) comes first, then `packages/view/dist`, found by
  `createRequire(import.meta.url).resolve("@sous-run/view/package.json")`. An installed cli has no
  view package, so the resolve fails quietly and only the packed copy counts.
- `scripts/pack.mjs` (prepack) fails when `../view/dist/index.html` is missing, and copies
  `../view/dist` to `packages/cli/view`. `pack.mjs clean` (postpack) removes it. cli's `files`
  gains `view`, and stage 7 dropped `page`. `.gitignore` gains `packages/cli/view/`.
- In dev, `vite` serves the page and proxies `/api` and every POST to `sous serve` on
  4318. The proxy sets the Host and removes the Origin header, which the server would refuse. A GET
  for a page stays with Vite.
- Stage 2 checks that `pnpm install` with pnpm 10 gives a working `vite build`. pnpm 10 runs no
  install script unless `onlyBuiltDependencies` lists the package.

## 10. Decisions

Each is a choice made here without the owner. PLAN.md's decision log has a line for each. Decisions
172 to 179 were in that log from stages 2 and 4, and were numbered here only after the build.
Decisions 180 and up come from the round after the build, when the owner tried the page on
2026-12-06 and asked for documents, search, a hiding sidebar and motion (PLAN.md, "What the owner
decided").

1. Decision: the page polls the open run and home each second while the tab shows
   (`refetchInterval: 1000`), and invalidates both after a POST. Catalog queries refetch on focus.
   Reason: the old `live.ts` read the deleted engine, a second leaves slack under gate 9, and
   structural sharing keeps unchanged data from redrawing.
2. Decision: a send to several writes one line per member, each after the first with `group` set
   to the first line's `seq`. Reason: grouping by text or by adjacent lines breaks when the brief
   falls between them or a member sends the same words twice.
3. Decision: the new page is behind `sous serve --new-page` until stage 7. Reason: the old page's
   tests must pass until the switch. Stage 7 removed the flag.
4. Decision: path routes with `base: "/"`, not the old hash routes. Reason: the server falls back
   to `index.html`, and `base: "./"` breaks nested paths.
5. Decision: the known projects are the serve folder and each top run's `projectDir` that still
   exists. The catalog reads each and the user scope, and Start uses the one picked. Reason: E
   shows several projects, and the runs record the folders sous ran in.
6. Decision: a run shows the avatars stored when it started, and an older run picks from the
   agent's name. Reason: a half-bad line then shows the same on runs and on the agent page.
7. Decision: `sous check` checks a workflow's agent files, and an agent file when no workflow has
   the name. Reason: gate 8 needs check to name a bad line, and check reads only workflows today.
8. Decision: a workflow's graph draws every route, a team run the `next` routes and each route
   taken or failed, and a session no graph but E's soloCard. The team hint says any member may
   hand to any other. Reason: `teamOfNames` links every member to every other, and E's hint does
   not match the code.
9. Decision: Base UI Toast and Drawer, not sonner and vaul. Reason: both add a `<style>` tag that
   the CSP blocks, and vaul's README says it is unmaintained.
10. Decision: `CSPProvider` with `disableStyleElements`. Reason: ScrollArea and Select add style
    tags otherwise.
11. Decision: ELK runs on the main thread from `elk.bundled.js`, behind `layoutTeam()`. If stage
    4's shots miss E, port E's `graph()` behind the same function. Reason: a team has about ten
    nodes, and the bundled file needs no worker and no eval. Replaced in stage 4 by decision 49.
12. Decision: the MCP list shows the kind and masked address in place of a tool count, no catalog
    reads rulesync, and a name in several files lists each config. Reason: no file sous reads
    holds a server's tools, and one config would hide a Codex server of the same name.
13. Decision: no `CALLERS` row for view. Reason: cli imports only types, and the row would force
    imports cli does not use.
14. Decision: with no Chromium, the stories fail and name the install command. Reason: a skipped
    story would pass a broken page.
15. Decision: a member shows joined while its hold's pid lives, with no leave button. Reason: the
    pid ends when the person leaves, and the page sees it within a second.
16. Decision: the join line runs node on the server's own `dist/cli.js` with `SOUS_HOME` set, and
    Copy command stays `sous join <run> <member>`. Reason: an app opened from the Dock may not
    have `sous` on its `PATH`, and a dev build must join through its own code.
17. Decision: E's thread kinds come from record fields, as section 1 lists. Reason: the record has
    no such kinds.
18. Decision: setup shows done after its turn, also in a running run. Reason: E's data shows it,
    and setup's work ends with its handoff to the start member.
19. Decision: Discard asks in an AlertDialog first. Reason: `sous discard` deletes the run's files
    and worktree, and Discard sits beside Resume.
20. Decision: browser stories use the playwright library under node:test. Reason: cli's tests
    already run there on a temporary HOME, so `pnpm test` keeps one runner.
21. Decision: panels focus with `preventScroll`, stay inside the canvas, and Popover and Menu are
    not modal. Reason: gate 2 says no panel moves the page, and a plain focus scrolls.
22. Decision: localStorage keeps five prefs, each access in a try and catch. Reason: gate 6 says
    the browser remembers the choice, and a private window can throw.
23. Decision: Approve takes an optional note, sent as `Approved.`, a blank line and the note, and
    Send back is a tell to the asker. Reason: gate 4 asks for a note on both, and the member reads
    the note in the approval's prompt.
24. Decision: filters and the member route replace the history entry. Reason: Back should leave
    the run page, not undo a click.
25. Decision: port the old redaction and MCP masking whole, and redact workflow sources, agent
    instructions and skill bodies. Reason: those files may hold a token. Amended in stage 3: an
    MCP string hides a dotted token only when it starts with `eyJ`, not any three dotted parts.
    Reason: the old rule hid hosts such as `mcp.linear.app` and `127.0.0.1`, which E shows.
26. Decision: a user workflow's page has a select of the known projects. Reason: E says "in the
    project you pick" for a workflow with no project.
27. Decision: elkjs 0.12.1. Reason: npm marks 0.13.0 deprecated, 0.12.2 came out after
    2026-11-21, and 0.12.1 has `lib/elk.bundled.js`. Replaced in stage 4 by decision 49, and the
    view package no longer depends on elkjs.
28. Decision: E's disabled Edit and New agent are `aria-disabled` buttons in a Base UI Tooltip.
    Reason: a disabled button gets no hover or focus, so its title would never show.
29. Decision: `?member=<name>` on the run route filters by a member with the card closed, and the
    phone's "See its messages" goes there. Reason: E's button hides the sheet and keeps the
    filter, and `/runs/$id/$member` always opens the card.
30. Decision: the toasts are "Command copied", "Branch name copied", "Sent to everyone" and a
    refused POST's `err`, and E's "Copied" label swap is not kept. Reason: Copy command closes the
    menu, so a label in it would not show, and gate 5 asks for a toast.
31. Decision: Join is enabled in every state but not started, and `can` is false only for a
    missing member, a done run, a member with no session or a live join. Reason: `sous join` sets
    the hold and waits for a working member's turn to end.
32. Decision: a note entry is one centered gray line that matches no filter and lights nothing. A
    refused entry is one compact gray row that lights its sender and matches a member filter on
    it. Reason: E draws neither, a note has no sender, and a question nobody could answer has no
    route.
33. Decision: the thread scrolls to its end when it opens, and on a new entry only when it was
    within 40 px of the end. Reason: the page redraws each second (decision 1), and E's scroll on
    each redraw would pull a reader away from older messages.
34. Decision: Start preselects `here`, and its agent select and chips list the user agents and
    the picked project's agents. Reason: `sous serve` starts in the folder the person works in,
    and `resolveAgent` finds no other project's agents.
35. Decision: a helper card says "Working on its task." while the helper works, and a member with
    no model shows "The program's default model". Reason: E has only a done helper and a fixed
    model, and the record names no default.
36. Decision: `layout.ts` is a port of E's `graph()`, and E's lane numbers bind it. Reason: gate 1
    compares shots, and ELK could not place E's lanes (decision 49).
37. Decision: focus stays in the textarea while the @ list is open, and the box drives cmdk's
    controlled `value` with `shouldFilter={false}`. Reason: cmdk's own keys work only from its
    input, and the person keeps typing in the box.

Decided while building stage 3:

38. Decision: every Join app runs the line through a shell. Ghostty runs `/bin/sh -c <line>`, and
    Terminal and iTerm type `cd '<folder>' && <line>`. Reason: the line sets `SOUS_HOME` and quotes
    its paths, which only a shell reads.
39. Decision: the join line passes `process.execArgv` too. Reason: `startWorker` does, and a cli
    started through a loader such as tsx needs it.
40. Decision: the Join apps are listed as paradev, Terminal, iTerm, Ghostty, and a join answers
    "Opened the session of <member> in <App>.". A missing member or app is a 400, and the other
    refusals are a 409. Reason: those are `statusOf`'s codes for a wrong request and a run's state.
41. Decision: a bad avatar line makes `sous check` exit 1 naming the file and the value, does not
    refuse `sous run`, and is a warning on the page. Reason: an avatar is only a picture, and gate
    8 asks `sous check` to name it.
42. Decision: `everyone` is true only for a group of two or more lines that reaches every member
    but setup. Reason: a send to the one member of a session is not E's "everyone" chip.
43. Decision: a start refuses a workflow name that is not a valid name, and a workflow missing a
    required input answers 409, as `sous run` exits 1. Reason: `teamOf` throws the same problem
    for both commands, and the Start dialog shows the text either way.
44. Decision: the MCP rows read Claude's local entry then `.mcp.json` for each known project, the
    serve folder first, then Claude's own config, then each project's `.codex/config.toml`, then
    Codex's own. A name in several files is one row with a config for each. A Codex entry with a
    `url` is http. Reason: that is the order the programs read them, and E shows one row a name.
45. Decision: a skill's and an MCP server's "Used by" match agent rows by name, an agent file that
    does not parse is a row with a problem, and the user agent folders are read once each by real
    path. Reason: the Claude config folder can be `~/.claude` itself.
46. Decision: `knownProjects` checks folders with `place.ts isFolder` itself, and `api.ts` takes no
    `exists` argument. Reason: `isFolder` is pure enough for the tests, which make real folders.
47. Decision: an agent or workflow entry that is a folder is skipped. Reason: reading it threw,
    and every catalog GET answered 500.
48. Decision: an MCP 404 names no project. Reason: `mcpView` reads every file, so a `?project`
    filters nothing.

Decided while building stage 4:

49. Decision: `layout.ts` is a port of E's `graph()`, and the view package does not depend on
    elkjs. Reason: ELK's layered run put reviewer above setup and moved verifier and done off the
    column, and one partition per member moved the column from x 28 to 125 and put the helper
    130 px below its member.
50. Decision: the overseer is off the graph, the @ list and @everyone, and its thread entries use
    the helper avatar kind. A session's solo card shows `team.start`. Reason: E has no overseer,
    and the person never hands it work.
51. Decision: Stop, Resume and Discard sit in the run head. A member's card has Message and Join,
    and a joined member's card has only Message (decision 15). Reason: E puts them in `runHead`,
    the contract has only `Run.can.stop` and `Run.can.resume`, with no stop for one member, and
    E's `joinActions` gives every member that is not a helper Message. Stage 4 first built Join
    alone, and its stage review put Message back.
52. Decision: the solo card says "the <agent> agent" when an agent file started the session, and
    otherwise names the program the session runs on: E's "a plain Claude Code session", or "a
    plain Codex session". Reason: E's sample has no agent file, and a session started from one
    is not plain. A session on Codex is not on Claude Code. `plainSession` in format.ts words both
    cards' text.
53. Decision: `/runs/$id` is the parent route of `/runs/$id/$member`. Reason: as sibling routes,
    opening or closing a card remounted the run page, which lost the pane's fold and the node to
    focus on close.
54. Decision: only a member node filters the thread. A click on done, "you" or a helper clears
    the filter, opens that node's card and marks the node `.sel`, and a second click keeps the
    card open. A helper's card route is its own id. Escape and Close clear the card and any filter
    at once. Reason: E's end and helper clicks call `clearSel` before `openPop`, `markGraph` marks
    an open end or helper card's node, and E's Escape calls `clearSel` too.
55. Decision: Home shows one needs card a run, holding its oldest need, with a muted "1 of N" when
    it has more, and "Needs you" counts the cards. A run whose only need sits in a helper stays
    under Running. Reason: E counts waiting runs and shows one card a run.
56. Decision: Home's head has "Start a run" at every width. Reason: E's CSS hides it nowhere.
57. Decision: when the clipboard is missing or refuses, Copy command shows "Could not copy. The
    command is sous join <run> <member>.". Reason: gate 5 asks for a toast, and the person still
    needs the command.
58. Decision: a session's solo card has E's Join actions for its member. Reason: E's `soloCard`
    calls `joinActions`.
59. Decision: Start lists a workflow name once, and when the picked project and the user both have
    it, the project's wins. With no agent picked for a team, Start focuses the agent select.
    Reason: `findWorkflow` picks the project's file first, and a duplicate row starts the same
    file.
60. Decision: the refused row is "<from> asked you, but nobody could answer, so it went on alone."
    with the question below it, and decision 32's reason is amended. Reason: `RefusedEntry.nobody`
    holds the question (`show.ts`), not a member name.
61. Decision: a route label's name is one sentence the page does not show: "Route <from> to <to>",
    then what the label shows, such as "pnpm test", "approval", "the last attempt failed" and
    "taken 2 times". The visible words are hidden from screen readers. A route with no label keeps
    "Route <from> to <to>" on its hidden stop. Reason: E's aria-label names only the route, and
    axe's label-content-name-mismatch fails a name that leaves out the label's visible words.
62. Decision: the route stops render after the nodes, through React Flow's `ViewportPortal`, so
    Tab reaches the nodes first. Reason: E's DOM has the nodes before the labels.
63. Decision: the Join menu passes Base UI's `initialFocus` without its type. Reason: Base UI
    1.9.0 reads `initialFocus` on `Menu.Popup` at run time but leaves it out of the type, and the
    menu must open with no scroll as the card does. The Join tests fail if an update drops it.
64. Decision: the overseer's helpers are off the graph with it. Reason: a helper's edge starts at
    its parent's node, and decision 50 drops the overseer's.
65. Decision: Start's agent chips are a group named "Agents, in order", not a list. Reason: E puts
    "Add an agent" among the chips, and a list may hold only list items.
66. Decision: the rail's needs button folds and unfolds the pane as its count does. The strip and
    the person card's Answer open the pane and focus the box. Reason: E gives the rail's buttons
    `data-act="pane"` and the strip and the person card's button `data-act="open-thread"`.
67. Decision: Home builds its needs cards only from running and waiting runs. A stopped run with an
    open question shows once, under Finished. Reason: E builds needs only from waiting runs, and
    `stopAsSeen` leaves a stopped run's question open, so it showed in two lists.
68. Decision: a running session with no holder says "<member> is idle" with its avatar. Its member
    is the first in `RunRow.avatars` that is not setup or the overseer. Reason: E's `runRow` gives
    every single run a line, as "agent is ...", and a session's member has a name.
69. Decision: Start stays disabled until the picked workflow's inputs have loaded. Reason: a click
    before then posted no inputs and got a 409 toast.
70. Decision: when neither the picked project nor the user has an agent, Start for a team shows the
    toast "No agents found. Add one to .claude/agents." and posts nothing. Reason: the agent select
    is disabled then, so decision 59's focus does nothing, and E has no such case.
71. Decision: a click in `#canvas` clears the card and the filter unless it lands on a node, a
    route's label, edge or stop, the card, or a button. Reason: E's handler clears on any other
    click in `#canvas`, and returns first for an element that acts on its own.
72. Decision: Message leaves an open @ list or approval note as it is, and only sets the box's mode
    and receiver. Reason: E rebuilds the box, which closes both, but resetting them pushed `Box`
    past the architecture test's cap of 250 lines for a function, and both close on Escape.
73. Decision: the @ list is named "Mention someone", on cmdk's listbox and on Base UI's popup.
    Reason: the popup is a dialog, and axe fails a dialog with no name. E's list has none.

Decided while building stage 5:

74. Decision: `?project` is the project's dir, URL-encoded, and `~` names the user's row, so every
    Build row links with it. Reason: with no `?project` sous serve answers with the serve folder's
    row first, so a user's agent that shares a name with the serve folder's had no URL.
75. Decision: a catalog detail read that sous serve answered, such as a 404, does not retry, and a
    read with no answer retries up to 3 times. Reason: "No such agent" showed only after about 7 s
    of retries.
76. Decision: a Build group's count shows once its list has loaded, and an agent with no model
    shows nothing in the age slot. Reason: E's counts come from loaded data, and E's agents all
    have a model.
77. Decision: a workflow's warning slot says "N problems" titled "sous check failed", "1 warning"
    titled "sous check has a warning", or "N warnings" titled "sous check has N warnings". Reason:
    G9, with E's title for one warning.
78. Decision: Start re-reads Home after a post without waiting for it, so its button enables before
    Home is read again. Reason: the post's answer is what Start acts on, and Start leaves the page
    on success.
79. Decision: a workflow's last runs list newest first by start time. Reason: the contract and
    `listRuns` sort that way, though E lists r-7k2m before r-3f9a.
80. Decision: triage's warning keeps catalog.ts's sentence, "The member triager has no agent file
    triager, so it runs as a plain Claude Code session.". Reason: E's line is the mock's wording,
    and the code's names the file.
81. Decision: the router writes `~` in a search as it is, not as `%7E`. Reason: URLSearchParams
    escapes it, and `?project=~` should read as typed.
82. Decision: an MCP row links with no `?project`. Reason: sous serve has one MCP page a name, with
    every config of that name.
83. Decision: a typed detail URL with no `?project` shows the serve folder's thing, else the
    user's, else the first other project's, and turns no sidebar row on. Reason: every row of the
    page links with `?project`, and a typed URL names no row.
84. Decision: a link from a run or a workflow to an agent, a workflow or a skill carries the dir it
    runs in, and sous serve answers with that project's thing, else the user's. Reason: that is the
    order a start resolves in, and the run knows its project, not the file's place. The sidebar row
    turns on only when that project holds the thing.
85. Decision: an MCP list row shows the distinct kinds and the first config's address, with no
    scope. Reason: G14 and DESIGN section 4 name only those; a server's page lists each config's
    scope.
86. Decision: an agent list row with no model shows only its program. Reason: E's row is
    "<program>, <model>", and "default" belongs on the agent page (G13).
87. Decision: a failed list read shows its message above an empty list. Reason: E has no such case,
    and the frame keeps its head.
88. Decision: the Tools row shows "all" for no tools line or an empty allow list, the allow list,
    "all but" the deny list, or both as "<allow>, not <deny>". Reason: G13 covers allow and deny
    alone.
89. Decision: an empty skills line shows a muted "none", and an agent with no instructions shows an
    empty box. Reason: E has neither case.
90. Decision: the agent page's "sous check" section shows only when the agent has problems. Reason:
    E's workflow page does the same.
91. Decision: the avatar swatches are named "Avatar shapes and colors". Reason: G12 asks for a name
    and gives none.
92. Decision: the MCP page shows each config as its own block, then one Used by block for the
    server. Reason: Used by belongs to the name, not to a config.
93. Decision: a project or local MCP config with no project shows the bare scope word. Reason: the
    contract allows it, and E has no such case.
94. Decision: on the workflow page a route label is a focusable button that selects nothing, and a
    click on it closes the card. Reason: E's route labels are buttons, and E's click handler
    filters by route only on a run page.
95. Decision: the workflow card shows Model only for a member with an agent file, and its Agent row
    says "built in" for setup. Reason: E's popMember on a workflow.
96. Decision: on the workflow page, done and "you" open E's end cards with no run. Reason: E's
    click handler opens popEnd on a workflow page too.
97. Decision: a workflow with problems shows an empty canvas. Reason: G9, and the contract sends no
    team.
98. Decision: a route's run command shows as the file writes it, with input placeholders left in.
    Reason: the workflow page shows the file, not a run.
99. Decision: the workflow page's Details tab sets the runview's tab-thread class, and the Team and
    Details tabs show only at 760 wide or less. Reason: `style.css` hides the canvas or the pane
    only by tab-team and tab-thread, as E's setTab does.
100. Decision: a user's workflow gets a Project select above Start, with here picked, and Start
    waits for Home. Reason: E's "in the project you pick" needs a place to pick it, and a start
    needs a project.
101. Decision: the workflow's Start leaves blank inputs out of the post and checks no required
    input first. Reason: Start's rule, and G8.
102. Decision: an input shows its description as its placeholder and as a hint below it. Reason:
    DESIGN section 11 asks for the hint, though E's pane has none.
103. Decision: a workflow's warnings show as written, and the last runs' ages are read when the
    page draws. Reason: the contract's warnings carry no "warning: " prefix, and the catalog reads
    do not poll.
104. Decision: the workflow page's source box takes focus with the Tab key and shows the focus
    ring. Reason: axe's scrollable-region-focusable rule fails a box that scrolls and cannot take
    focus, and E's box scrolls.
105. Decision: the build pages' browser story checks no sidebar row for a name that the user and a
    project share. Reason: E's catalog has no such pair, and the fixture holds E's catalog; the
    view's tests cover the pair with their own data.
106. Decision: the build pages' story starts a team of painter and sketcher, so gate 8 checks
    painter's avatar on its agent page, its sidebar row, its graph node and its thread message, and
    sketcher's pick on its page, its row and its node, at first and after a reload. Reason: gate 8
    says "everywhere", and a session draws no graph node.

Decided while building stage 6:

107. Decision: the screen list in the cli's test helpers is a function of the fixture, not a
    constant. Reason: the fixture's project dirs are temporary, and the workflow, agent and skill
    screens link with `?project` as their sidebar rows do.
108. Decision: the screens story shoots E only when SOUS_PROOF_DIR names a folder, and then writes
    E's and the page's shots and screens.md there. Without it, the page's shots go to a temporary
    folder. Reason: E's shots and the file are proof for docs/proof/view/, and `pnpm test` must not
    write into the repository.
109. Decision: the screens story checks that Newsreader has loaded as a FontFace before it shoots
    E. Reason: a shot taken before the font loads shows the fallback serif, and the pair then
    differs for no reason.
110. Decision: each shot waits 300 ms after its ready selector. Reason: the graph's layout and the
    thread's scroll settle within that time on this machine, and the default run stays under 40 s.
111. Decision: the screens and width stories fix the page's clock at FIXTURE_NOW with reduced
    motion. Reason: the ages then read as E's, and no transition is caught halfway.
112. Decision: on a phone, a list row's right column takes at most half the width and ends in an
    ellipsis. Reason: an agent's Used by row with a long description widened its page to 478 px.
    PLAN named a min-width, but a max-width is the rule that stops the overflow. Home's Next rows
    wrap instead (decision 222).
113. Decision: the run head's Works in folder and the workflow page's file path break anywhere, at
    every width. Reason: a long absolute path widened the page on a phone, and the break never
    shows on a desktop's short paths.
114. Decision: the thread pane takes a `shown` prop, true when the pane is open on a desktop or the
    Thread tab is on a phone, and the thread scrolls to its foot each time it turns true. Reason:
    on a phone the pane is never folded, so the thread opened at its top.
115. Decision: openThread sets the Thread tab and unfolds the pane at every width. Reason: one call
    serves both layouts, and a stage 4 test opens the pane by it on a desktop.
116. Decision: the run head's tabs render at every width, and the CSS hides them above 760. Reason:
    E does the same, and the page then has one tree for both layouts.
117. Decision: the sidebar's project groups and the Build lists sort by name, where E keeps its
    data's order. Reason: sous has no order of its own for projects, agents, skills or MCP servers,
    and a name sort keeps a row in one place across reloads.
118. Decision: a message's text stays Markdown, with its blocks drawn as E's pre-wrap text reads:
    one empty line where the text has a blank line, lists at the text's left edge, headings at the
    text's size in bold, and a pending approval's draft as plain text in E's `.draft`. Reason:
    members write Markdown, and E's look is plain text.
119. Decision: a phone's topbar on an MCP server's page names the server, where E's says "MCP
    servers". Reason: every other detail page's topbar names its thing, as E's skill page does.
120. Decision: a workflow run's title is its workflow's name and the first input sous recorded for
    it, "implement-ticket TK-142", and any other run's title is its brief's first sentence without
    one trailing period. Reason: E shows the ticket's own title, which lives in Linear, not in
    sous, and four runs of one workflow all read "implement-ticket" without the input.
121. Decision: the thread leaves out the message sous writes from the person to setup with the
    setup prompt. Reason: the person never wrote it, and E's thread has no such entry.
122. Decision: the fixture's implement-ticket route to the reviewer runs `pnpm test`, where E's
    runs "{{test}}". Reason: sous runs a route's command as written and gives each input as
    SOUS_INPUT_<NAME>, so "{{test}}" would run as is in bash.
123. Decision: Home's needs cards come newest need first. Reason: E's do, and the server lists runs
    in its own order.
124. Decision: a path under the person's home shows as "~/..." on every page, and links keep the
    whole folder. Reason: E reads "Works in ~/code/web", and a whole path broke the run head in
    three lines on a desktop.
125. Decision: a message's brief entry shows the brief's first paragraph, the text up to its first
    blank line, and E's "The full brief" toggle when the brief is more than 20 characters longer.
    Reason: sous writes the whole brief as the entry, so E's toggle never showed, and a first
    sentence cut a brief that starts "1." or "e.g." to nothing. E shows r-9d4c's one-paragraph
    brief whole.
126. Decision: a working member's line words the common tools as E does, "reading
    src/lib/date.test.ts" and "running pnpm test", and keeps "using <tool>: X" for any other tool.
    Reason: E's words, and sous knows only the tool's name and its argument.
127. Decision: the setup entry reads "<name> readied the worktree: <message>", or "readied the
    folder:" when the run works in place. Reason: E's words, with the place sous knows.
128. Decision: ages floor, so 6 h 50 m reads "6h ago". Reason: E's ago() floors, and the run head
    and the sidebar row then agree.
129. Decision: the workflow page's Start stacks each input's label above a full-width box with no
    hint line. Reason: E's form, and the Inputs table above it already gives each description. This
    replaces decision 102's hint line; the description stays the placeholder.
130. Decision: the workflow page's Brief joins a paragraph's lines as Markdown does and keeps the
    {{name}} marks. Reason: E's paragraph runs on, and the file's hard wrap is not something the
    reader wrote for the page.
131. Decision: the disabled Edit and New agent buttons take E's opacity 0.5 through a style prop.
    Reason: they are aria-disabled buttons in a Tooltip, which E's `.btn:disabled` rule does not
    match.
132. Decision: a workflow run whose first input is empty reads as the workflow's name alone, even
    when a later input has a value. Reason: "implement-ticket pnpm test" would name the wrong
    thing.
133. Decision: the thread leaves out every message from the person to setup whose text is the setup
    prompt, not only the first. Reason: a message with the prompt's exact words comes from sous,
    not from the person.
134. Decision: a search tool names its pattern before its folder, "searching formatDay", and
    Codex's file changes read as "editing" with each path. Reason: the pattern is what the member
    looks for, and Codex records its changes under Edit.
135. Decision: a message's Markdown block sits one line of its own height under the block before it
    only where the text has a blank line between them, and touches it otherwise. A list has no
    indent, its markers sit inside it, "- " for a bulleted list and "1." for a numbered one, and a
    nested list indents 2ch. Headings are 1em in bold. All of it goes through style props the
    Markdown renderer sets. Reason: E prints the text with pre-wrap, so a line under another
    touches it and "1. ..." starts at the left edge, and style.css takes no new rule.
136. Decision: a brief at most 20 characters longer than its first paragraph shows whole, with no
    toggle. Reason: E's rule, and no text is hidden behind a toggle that adds little.
137. Decision: a pending approval's draft in the thread shows its hidden characters as codes, as
    the rest of the thread's plain text does. Reason: the thread's one rule for text the person
    approves.
138. Decision: ages a day or more away read "Nd ago" or "in Nd", not a date, and "just now" covers
    under one minute either way. Reason: E's ago() floors and has no dates, and with flooring a 50
    s gap would read "0m ago".
139. Decision: the disabled Edit and New agent buttons also take E's default cursor and keep their
    background on hover. Reason: E's button:disabled and .btn:disabled:hover rules, which an
    aria-disabled button does not match.
140. Decision: GET /api/home names the user's home folder, and the page shortens the paths it
    shows, while links and posts keep the whole path. Reason: one field in the contract, and the
    server stays the only reader of the home folder.
141. Decision: the focus walk and the keyboard paths run in the light theme only, and axe runs in
    both. Reason: focus and keys do not change with the theme, and the walk is the story's slowest
    part.
142. Decision: the text fields, the box and the needs card show focus as a 1 px box-shadow in E's
    edge color, written in flow.css. Reason: E's text fields set outline none and draw no ring, and
    gate 12 asks that focus always shows. style.css stays E's file.
143. Decision: a route with no label gets a 12 px focus stop that draws an outline when the
    keyboard reaches it. Reason: the stop was a hidden 1 px box, so the keyboard reached it with
    nothing to see.
144. Decision: the run page stops reading a run while its discard posts, and drops it from the
    cache once Home shows. Reason: the page read the gone run and logged four 404s.
145. Decision: the thread shows setup's note above the brief. Reason: sous writes the brief when
    setup hands to the start member, so the note comes first in the run's own order. E shows the
    brief first.
146. Decision: the Build sidebar lists billing-api's setup agent, so the fixture shows six agents
    where E shows five. Reason: sous adds the member setup only when the project has the agent
    file, and the page lists every agent file.
147. Decision: a brief's first sentence, for a run's title, ends at the first ".", "?" or "!" that
    a space follows and whose word before it has a letter and no period of its own. Reason: "1.
    Read the ticket." and "Use e.g. the queue." were cut to "1" and "Use e.g".
148. Decision: setup's note lowercases the first letter of its text when the next letter is
    lowercase, so "Installed the packages" reads "installed the packages" and "TK-139" stays.
    Reason: E's words, "setup readied the worktree: installed the packages".
149. Decision: the MCP page's Used by row sits in the last config's list, once. Reason: E has it in
    the one list, and the separate section added a gap above it.
150. Decision: a relative SOUS_PROOF_DIR is read from the repository root. Reason: the package's
    test script runs in packages/cli, so docs/proof/view would have landed in packages/cli.
151. Decision: a list item whose first block is a paragraph shows that paragraph inline, so the
    item's marker sits on the paragraph's first line. Reason: with markers inside the list,
    Chromium draws the marker on a line of its own above a block paragraph, 21.7 px above the text.

Decided while building stage 7:

152. Decision: `sous serve --new-page` exits 2 as an unknown flag, like any flag sous does not
    take. Reason: the flag was never released, so nothing needs it to keep working.
153. Decision: the old page's addresses, /page.js, /page.css and a member's transcript address,
    answer 200 with index.html like any other page path, and the page shows its not-found text.
    Reason: one rule for every address that is not the API or an asset, and an old link lands on
    the page.
154. Decision: the switch's tests start a real `sous serve` with no flag and compare the body with
    the view's built index.html, so they need `pnpm build` first. Reason: that way main.ts's flag
    handling is tested too, and the page served is the one that ships.
155. Decision: markdown.ts keeps only `plain`, which takes the Markdown marks out of a one-line
    summary in the page's JSON. Reason: the page draws a whole message's Markdown itself, and no
    other caller used the HTML helpers.
156. Decision: the cli build stays a plain `tsc -b`, which leaves an old dist/page.js in a checkout
    built before the switch. Reason: a release builds in CI from a fresh checkout, where no old
    file exists, and a clean step would slow every local build.
157. Decision: the page goes into the changelog's 0.2.0 (unreleased) section as a "### The page"
    part, with no new version header, and `resume --note` stays among the gone flags while `approve
    --note` is listed as new. Reason: 0.2.0 is not released, and 0.1.0's resume took --note.
158. Decision: the README and the changelog say the strip on the graph shows what needs the person,
    or else the last message. Reason: that is what graph/strip.tsx shows.
159. Decision: the sous skill tells the agent to give the user `sous serve` to type when a run
    waits for them, and not to run it. Reason: serve runs until stopped, as the skill already says
    of `sous join`.
160. Decision: AGENTS.md and the README's package table name `view` as the third package. Reason:
    the architecture test has three packages since stage 2, and the prose said two.
161. Decision: the old page's action tests read GET /api/home and /api/runs/<id> and post tell,
    approve, stop and resume as the page does, in page-actions.test.ts, and page.test.ts goes. The
    checks of HTML markup (bold and list tags, a command's output behind a click, the SVG) go,
    since the view's tests check that drawing. Reason: ruling Q4, and the JSON holds every value
    the HTML showed.
162. Decision: the run's approval need stands for the page's Approve and Send back buttons, since
    the run's `can` flags have no approve flag. Reason: the page shows those buttons for an
    approval need.
163. Decision: the fake tests and the live stories read the JSON with one helper,
    test/helpers/api.ts, and the live stories' page.ts goes. Reason: AGENTS.md puts a helper two
    test files need in test/helpers/.
164. Decision: live story 5 reads the run's needsYou and needs in /api/home where it read the
    "needs you" group. Reason: the JSON lists runs newest first, and the page groups them itself.
165. Decision: live story 17 folds the thread, checks the strip's question, opens the box from the
    strip and answers there, on desktop in the light theme. It also checks the thread's four
    messages and that the picker took two turns. Reason: the strip and the box are the two places
    the page asks the person.
166. Decision: the view's test/markdown-inert.test.tsx checks that HTML in what an agent writes
    shows as text and a javascript: link gets no address, in the page's Markdown component. Reason:
    the old markdown() test checked that, and stage 7 removed it with that code.

Decided while checking the gates:

167. Decision: `centerGraph` scrolls nothing when an element in the canvas has the focus. Reason:
    on a busy machine, Tab reached r-2b7e's "you" node at 375 before the frame that centers the
    graph, and the centering then scrolled the canvas to another node and left the focus out of
    view.
168. Decision: the agent page's Tools row leaves out `mcp__<server>` for each server of the MCP
    servers row, unless the allow list names nothing else. Reason: sous adds those entries to the
    file's list so the session can use the servers' tools, and E's Tools row shows the file's list,
    such as writer's "Read, Grep, Bash(git log:*)". An `mcp__<server>` entry the file lists itself
    is left out too, and the MCP servers row still names that server.
169. Decision: Start's "A team of agents" form opens with no agent picked. Reason: E's form opens
    with implementer and reviewer, which are its sample data. A form that opened with agents the
    person did not pick would start agents they did not choose.
170. Decision: Join in paradev first finds paradev's project for the member's folder: the one in
    `paradev projects list --local --json` whose folder is the main checkout of the folder's git
    repository, or the folder itself outside git. It passes that id as `--project` to `worktrees
    open`, with `--json`, and reads the workspace's id from the JSON. With no such project it
    fails with "paradev has no project for <main checkout>. Add the project in paradev, or join in
    another app.". When the list is not JSON, it fails with "paradev projects list printed no list
    of projects:" and the first line paradev printed. Reason: the lead's
    QA with paradev 2.0.12 found that `worktrees open` needs `--project`, and that paradev prints
    JSON under an agent's environment even with `--quiet`.
171. Decision: the card beside a node has `sticky` on its positioner and a `max-height` of
    `--available-height`, and scrolls when its content is taller. Reason: at 1100x640 no side of
    reviewer's node had room, so the card went under the node and ran past the window's foot,
    out of reach. E's place() keeps the card in the window the same way.
172. Decision (stage 2): the `view` option of `serve()`, when given, is the only folder checked
    for the page. Reason: the 503 test needs a folder with no `index.html`, and `pnpm build` makes
    `packages/view/dist`.
173. Decision (stage 2): the phone topbar keeps 8 px on its right, not E's 96 px. Reason: E's 96
    px made room for the mock's theme control, which the page does not have.
174. Decision (stage 2): a top run's `needsYou` follows the old page's `groupOf`, true when the run
    or one of its helpers needs the person. Its `needs` holds only its own questions, and a
    helper's show on its helper row. Reason: a `Need` names no run, and the page answers a
    helper's question on the helper.
175. Decision (stage 2): a project's key is its folder, and its name is only shown. Reason: two
    projects can share a folder name.
176. Decision (stage 4): `ui/icons.tsx` keeps one check, one x and one down chevron in a shared
    part. Reason: two lanes each added `CheckIcon`, and the merged build failed on the duplicate
    export.
177. Decision (stage 4): `format.ts` gains `formatDuration`, ported from `a3294b40^`. Reason: the
    gate line's "passed in 41s" needs it.
178. Decision (stage 4): a style prop stands in where E's `style.css` has no rule, such as the
    card's position and width in its portal. Reason: `style.css` is E's file as it is, and the CSP
    allows style props.
179. Decision (stage 4): kept as built: ask edges follow `team.asked` order, the sidebar's status
    groups sort by age, the run row's age is `aria-hidden`, `sous.folded` is never pruned, the
    prefs reset in a private window, the view chunk is over 500 kB, and the slack token in the MCP
    address shows as `••••` where E shows `xoxb-••••••••`. Reason: each matches E or costs nothing
    a person sees, and none is a gate. The masking hides a token's kind on purpose.
180. Decision (polish): a document is a `variant="doc"` prop on `Markdown`. Its plugin only shows
    hidden characters, also those written as character references, and the chat variant is
    untouched. Reason: the thread must render exactly as before, and a document needs real
    headings, lists and tables.
181. Decision (polish): a document's headings keep their Markdown levels, so a body's `#` is an h1
    under the section's h2. Reason: the author's levels carry the document's outline, and axe
    passes.
182. Decision (polish): a document's code block and table box take the focus with Tab, and a table
    sits in a `div.doc-table` that scrolls sideways. Reason: axe's scrollable-region-focusable rule
    fails a scrolling box the keyboard can't reach, and the table element keeps its meaning.
183. Decision (polish): a document's text is 14 px at a line height of 1.6, as `.pre` was. Headings
    are 20, 17 and 15 px for h1 to h3 and 14 px below, at weight 500, and bold text is 500 too.
    Reason: the page loads Plex Sans only at 400 and 500, so a heavier weight is a faked bold.
184. Decision (polish): inline code sits on `--bg-selected`, a code block and a table's header on
    `--band`, and table borders and the blockquote rule use `--border-strong`. Long words wrap, but
    a table's cells don't, so a wide table scrolls inside its box. Reason: colors come from the
    tokens, and nothing scrolls the page sideways at 375.
185. Decision (polish): the skill page leaves Instructions out when the body is empty or only
    whitespace. The agent page keeps its section when the instructions are empty, as before.
    Reason: an empty box under a skill says nothing, and the agent page's section is E's.
186. Decision (polish): the cli fixture's writing-tests skill has a Markdown body with a heading, a
    nested list, a code block, a table and a bold word (`WRITING_TESTS_BODY`), and width.test.ts
    checks it at 1440 and 375 in both themes. The view fixture keeps its plain sentence. Reason:
    the story needs each part of a document, and the long line and the wide table test the scroll
    at 375.
187. Decision (polish): the sidebar's Search row sits above the Run and Build switch. On a phone, a
    Search button at the topbar's right end opens the palette, and the waiting count moves left of
    it. Reason: the search covers both modes, and a phone's sidebar is a closed drawer.
188. Decision (polish): the palette ranks its rows itself, scored by cmdk's own `defaultFilter` with
    the name as the main value and the other words worth less. Groups sort by their best row, and
    ties keep Runs, Workflows, Agents, Skills, MCP servers. Reason: cmdk sorts the rows inside a
    group but never reorders the groups, so "writ" put a run above the writer agent.
189. Decision (polish): the palette's highlight returns to the first row when the query or the first
    row changes, and cmdk's Vim keys are off. Reason: Ctrl+K would otherwise move the highlight.
190. Decision (polish): an empty query shows at most 5 rows a group, with the runs that need you
    first. Reason: the needs come first everywhere on the page.
191. Decision (polish): the search never reads a message's or a need's text. A row that belongs to no
    single project reads "every project", and a middle dot separates the project from the
    description. Reason: the owner limited the search to names, titles, projects and
    descriptions.
192. Decision (polish): 'Nothing matches "<query>".' sits outside the results list, in a
    `role="status"` region that is always there. Reason: axe fails a list that holds anything but
    its rows, and a screen reader hears the region change.
193. Decision (polish): the sidebar's choice is stored as "hidden" under `sous.sideHidden`, and
    showing it removes the key. The hidden sidebar is inert. Reason: inert takes it out of the tab
    order and the accessibility tree.
194. Decision (polish): while the sidebar is hidden, `.page`, `.run-top` and `.canvas-hint` start 56
    px from the left, the Show button's room. Reason: the button then covers no title, control or
    text on any page at 1440, 1180 and 800.
195. Decision (polish): one window keydown listener handles Cmd+K and Cmd+B, and both work from a
    field, as in Linear and Slack. Cmd+K works on a phone, and Cmd+B does nothing there. Reason: a
    person writing in the box should not have to leave it to search.
196. Decision (polish): the shortcuts do nothing while an input method composes, or while the @ list
    is open, which marks its popup `data-takes-keys`. They still prevent the browser's default
    then. Reason: the review found Cmd+K over an open @ list left the list drawn above the
    palette, and off a Mac Ctrl+K would move the focus to the address bar.
197. Decision (polish): a shortcut goes by the typed letter when it is Latin, and else by
    `event.code`. Reason: Dvorak keeps its own B, and a Russian layout uses the B key's place.
198. Decision (polish): the palette's scrim is at z-index 70 and its popup at 71, above the tooltips
    and toasts at 60, so a toast that appears while the palette is open sits under the scrim.
    Reason: no popup may draw over the palette.
199. Decision (polish): tokens.css holds three curves with the values of Emil Kowalski's rules,
    `--ease-out`, `--ease-in-out` and `--ease-drawer`, and each duration as a token. Nothing eases
    in. Reason: the owner pointed to those rules, and an ease-in starts slow, so the page answers
    late.
200. Decision (polish): a press takes 140 ms, a hint 125 ms, a popover or a menu 180 ms, a dialog
    220 ms and a sheet 260 ms. A fold, a message, a toast, the pane and the sidebar take 200 ms. An
    exit takes 140 ms, a color change 100 ms and a chevron 120 ms. The 300 ms limit leaves out the
    loops, the spinner and the typing dots. Reason: each answer to the person stays under 300 ms,
    and an exit is quicker than its entry.
201. Decision (polish): a popup starts at scale 0.96 and opacity 0 and grows from
    `--transform-origin`, which Base UI's positioner sets on the trigger's side. A dialog stays
    centered with `translate: -50% 0`, which leaves `transform` to the scale, and its backdrop
    fades. On a phone a dialog is a sheet from the bottom, with no translate. Reason: a popup that
    grows from scale 0 jumps, and one that grows from its trigger shows where it came from. The
    review found the translate put the phone's Discard sheet half off the screen.
202. Decision (polish): the member card enters with a `.enter` class and `@starting-style`. A card
    that is open as the page loads shows still, and the card closes with no motion. Reason: Base UI
    plays no open transition for a popup that mounts open, and closing the card changes the address,
    so React removes it before an exit could play.
203. Decision (polish): a phone sheet slides on `--ease-drawer` and follows a swipe through
    `--drawer-swipe-movement-y`. Reason: Base UI's drawer sets that variable as the finger moves, so
    the sheet stays under the finger.
204. Decision (polish): the pane slides in only when it opens again after a fold (`.pane-reopened`),
    and `.pane-slot` clips the slide. Reason: a pane that is open as the page loads must not move.
205. Decision (polish): a project group in the sidebar folds both ways on its height. Its panel
    always holds the group's runs that don't wait for the person, and the waiting runs stay outside
    it. Reason: the review found the group shut in one frame, because the panel emptied before Base
    UI could close it.
206. Decision (polish): the sidebar slides away. Its column narrows from `--side-w` to 0 in 200 ms
    on `--ease-out` and clips the sidebar, which keeps its full width at the column's right edge
    (`justify-self: unsafe end`). The pages' 56 px of left padding and the canvas hint move on the
    same curve and duration. The sidebar turns invisible as its slide out ends and stays inert, and
    it turns visible as it starts to show. A second Cmd+B midway turns the slide back from where it
    is. Under reduced motion all of it changes at once, and the Show button always shows at once.
    Reason: the sidebar follows its column through layout alone, so its edge stays at the column's,
    its text never wraps, and the title moves with it with no jump. The review found that a sidebar
    moved by a transform of its own left its column by up to 83 px when the slide turned back.
    Visibility takes it out of the tab order once it is gone, where decision 193's build used
    `display: none`.
207. Decision (polish): a message that arrives while the page is open fades and rises in. Every
    entry past the thread's length at the page's first current read fades in, and once no new entry
    has come for 400 ms they count as seen. A read is current when it is at most a second older than
    the visit, the moment its route's loader started. Reason: the review found a message written
    while the person was on another run faded in on their return, because the page first showed the
    thread the cache held.
208. Decision (polish): nothing moves on a page load, a page change or a hover, and the graph, the
    search palette, the tabs and the segmented toggles stay still. The palette and its scrim show
    and leave at once, and margins center the palette. Reason: the owner's plan left page changes,
    hovers and the palette still, and the palette opens from the keyboard. The plan's gliding graph
    member is left out, because the graph's edges are drawn paths that cannot follow a node as it
    glides.
209. Decision (polish): reduced motion keeps the fades and drops every translate and scale, the
    project fold, the sidebar's slide, the spinner and the typing dots. Reason: a fade moves nothing
    on the screen.
210. Decision (polish): each route's loader reads its page's data before the page shows, for 1000 ms
    at most, and a link the pointer rests on reads ahead (`defaultPreload: "intent"`). A loader
    reads again an answer a second old or more, and a visit waits for its loader even to a page the
    router still holds (`defaultStaleReloadMode: "blocking"`). A page's query refetches on mount
    only data older than a second, and doesn't retry on mount. A failed read shows on its page as
    before. Reason: a page no longer shows an empty frame first, and a page the person comes back to
    opens on what it holds now, not on what it held then.
211. Decision (polish): the root route reads `/api/home` too, and the router takes the query client
    through its context (`createRootRouteWithContext`), which main.tsx and the tests' app helper
    pass. Reason: `useShortPath` needs the home folder before the page shows, or a path shows in
    full, and the loaders fill the same cache the pages read.
212. Decision (polish): the shell reads the workflow, agent, skill and MCP lists when the browser is
    first idle after the first page shows (`usePrefetchSearch`), and holds up no page. Once a list
    it shows has not come as it opens, the palette's list keeps its full height until it closes.
    Reason: on its first open the palette grew from 244 to 467 px as the lists came, and on an empty
    home it then shrank to 55 px, which is the kind of jump the owner asked to remove.
213. Decision (polish): Base UI's CSS variables get defaults in tokens.css. Reason: the tokens test
    requires every variable style.css reads to be defined there.
214. Decision (polish): the stories call `settled(page)` before they look or run axe. It waits until
    no Base UI part is starting or ending, then for two rounds, two frames apart, with no running
    animation, loops left out. `motion-css.test.ts` allows `visibility` as a transition property,
    and `padding-left` and `left` in the two rules that move the page tops. Reason: the review found
    axe checked the Discard dialog at opacity 0 on some runs. Visibility flips and moves nothing,
    and the page tops have to move with the column.
215. Decision (second round): above 760 wide the thread pane folds to its rail, and opens again, as
    the run view's second column narrows to 53 px and widens back, on `--dur-pane` and
    `--ease-out`. The slot clips the pane, which keeps its width and fades. The rail lies over the
    slot's left edge and fades in. This replaces decision 204. Reason: the owner found the fold had
    no motion.
216. Decision (second round): a page that comes in fades in and rises 4 px in 180 ms
    (`--dur-page`) on `--ease-out`. shell/shell.tsx runs it with `element.animate` on the main
    area's children, as the CSP blocks injected styles. Reduced motion keeps only the fade. The
    first page and a move between one run's routes show still. This replaces decision 208's still
    page change. Reason: the owner asked for a smoother page change. shell.tsx reads the token's
    unit, as the build writes `180ms` as `.18s`.
217. Decision (second round): the sidebar's logo and the favicon are the sous mark of
    `docs/brand/`, in its two coppers, `--mark-front` and `--mark-back`, with the lighter pair in
    the dark theme. Reason: the owner asked for the real logo in place of E's "s" tile.
218. Decision (second round): every control answers the pointer the same way. Its colors change on
    `--dur-color`, and it scales to 0.97 under the press, a wide row to 0.985. A disabled control
    does not press. A graph's node and an arrow's label only change their colors, as a transform
    places them. Reason: the owner asked that every button move, and the same way.
219. Decision (second round): every group of the sidebar folds from its head: a project, a status
    group and a Build list. A folded group shows none of its rows, a waiting run included. The
    fold keys in `sous.folded` are the project's dir, `status:<group>` and `build:<list>`. This
    replaces decision 205's waiting runs outside the panel. Reason: the owner asked to fold each
    group, and found a folded project still showed runs.
220. Decision (second round): the page has no Build list pages. `/workflows`, `/agents`, `/skills`
    and `/mcp` show the not-found page, and a Build list's head is one button that folds the list.
    Reason: the owner said the lists need no page of their own, and a click on Workflows should
    only fold it.
221. Decision (second round): the Build switch opens the last Build page, else the first workflow,
    agent, skill or MCP server, in that order. With nothing in Build, it shows the empty lists over
    the open page and keeps the address. A list path kept in `sous.lastBuild` counts as none.
    Reason: Build has no page of its own now, and an older page may have kept `/workflows`.
222. Decision (schedules): a row of Home's Next wraps its text at every width, instead of the
    half-width right column and ellipsis of decision 112. The title and the right side share a
    line when both fit, else the right side takes a line of its own. Either one breaks anywhere
    when it is wider than the row, and the lines under them wrap. Reason: schedules gate 12 found
    triager's next time and nightly's hold instruction cut at 375.

## 11. E behavior checklist

Each bullet is a behavior of `mocks/e-graph-chat/app.js` and the file in `packages/view/src` that
builds it. Texts are E's, word for word. The build-planner makes tickets from this list.

### shell/shell.tsx, topbar.tsx, router.tsx, pages/not-found.tsx
- A navigation remembers the last Run and Build page (prefs), clears the selection, resets the
  phone tab and closes the phone sidebar.
- `/runs/$id/$member` opens that member's card. `/runs/$id?member=<name>` filters to the member
  with the card closed. The Join menu opens only on a click of Join's "Open with" arrow.
- Escape closes the open menu, else the selection and card, else the drawer. Cmd or Ctrl+Enter
  clicks Send, Send answer or Approve. A click outside closes a menu.
- An unknown name shows E's "No such run", workflow, agent, skill or server page.
- The topbar's "Open the sidebar" opens the drawer, its where label names the page or the run,
  and its needs count links home, titled "N runs need you".
- E's mock control, the sample state switch, is not built.

### shell/sidebar.tsx, run-groups.ts
- The Run and Build switch opens the last page of that mode. Build has no page of its own
  (decision 221).
- Run mode has Home with a needs count, "Start a run", and "Runs by" with project and status.
- Runs sort waiting first, then running, then the rest, then by age. The age is the oldest need's
  time, else the start, else the end. A row has the run icon, the title and E's `shortAge`.
- Every group folds from its head, and a folded group shows none of its rows (decision 219). A
  project head has a titled needs dot and a count. Status groups are Needs you, Running and
  Finished.
- Build mode lists Workflows (E's "1 warning", or the count, when `warnings` is not empty), Agents
  (an avatar of 18, the model without "-codex", and a disabled "New agent" with its hint), Skills
  and MCP, each group with a count.
- The side list keeps its scroll position as the page redraws.

### ui/icons.tsx, ui/avatar.tsx
- Run icons and words for each status, with "Needs you" for waiting.
- Member icons by state. Working uses running, asking uses waiting, not started is a dashed
  circle, and the others have their own.
- An avatar is its shape in its color. You, done, setup (stone), a helper (a dashed circle) and
  @everyone have E's own drawings. The letter shows at size 18 or more. `avStack` shows up to 3.

### pages/run.tsx, run-head.tsx
- Actions are Stop for a running or waiting run, Discard for a done one, and Resume and Discard
  otherwise. Discard asks first (decision 19).
- The meta line has the status, E's "Waits for you to leave the session" when the holder is
  joined, the id, the branch with a copy button or "Works in folder", the Workflow link, "One
  session" or the team, the Project and Started. The branch copy shows the toast "Branch name
  copied".
- On a phone the tabs are Team or Session, and Thread with a count and a dot for an open need. The
  Thread tab scrolls the thread to the bottom.
- Opening the thread sets the Thread tab and unfolds the pane, so it works at either width, and
  focuses the box with `preventScroll`.

### graph/layout.ts
- `layoutTeam` is a port of E's `graph()`, and the numbers below bind it (decision 36).
- Sizes are E's. Members are 212x70 and 60 apart, setup is 180x52 and done 88x34. Helpers (148
  wide) and "you" (92 wide) are 36 tall and 12 apart. The padding is 28.
- A forward and back pair between neighbors sits 14 each side of the middle. Back skips take lanes
  on the left from `min(0, minX) - 26`, and forward skips on the right from `gapMaxX + 26`, 30
  apart.
- Helpers and "you" sit beside their member, in a column at
  `max(NW + 64, laneMaxX + 32, NW + personLw + 44)`.
- `labelWidth` is `run.length * 7.3 + 12` for a command, else 62 for an approval, plus 20 when
  `failLast` is true and 24 for a count.

### graph/team-graph.tsx, member-node.tsx, route-edge.tsx, center.ts
- Edges are ask (the open route to you), idle-person (a route to you never taken), last and taken,
  with E's four arrowheads. Helper edges run from the member that started the helper.
- A route label is a button "Route a to b" with the command or "approval", a fail icon titled "The
  last attempt failed" when `failLast` is true, and a count titled "Taken N time(s)", from
  `routeStats`.
- Nodes are notstarted, working, asking, joined, lit (the holder) or setup, with the state icon and
  E's `memberLine`. On a workflow page the line is the model and effort, setup's "built in" line,
  or the "no agent file" line.
- The done node lights when the run is done. The "you" node asks while a need is open, with the
  count when there are several. A helper node has its avatar, name, and "helper" or "joined".
- The canvas hint differs on a run and on a workflow. `centerGraph` runs when a run opens.
- A click on a node toggles its card and filter, and one on a label or edge toggles the route
  filter. The done, "you" and helper nodes open their cards. A click on the empty canvas clears.

### graph/strip.tsx, chat/pane.tsx
- The strip shows on desktop only while the pane is folded, and on a phone on the Team tab. A
  click on it opens the pane, or the Thread tab on a phone, and focuses the box.
- With a need, the strip has the asker's avatar, its ask, the time, the first line, and Review or
  Answer, plus the count when there are several. Otherwise it has the last message as "X to Y"
  and "Open the thread".
- The pane's head has "Thread", a count, and "Fold the thread". The rail has "Open the thread", a
  count titled "N messages", a needs button titled "X waits for you", and up to 3 recent speakers,
  each titled with its name.
- The pane keeps the box's text through a fold. The thread scrolls to its end when it opens, and
  on a new entry only when it was within 40 px of the end.

### chat/thread.tsx, entry.tsx, filter-bar.tsx
- A brief is mine, with "The full brief" toggle when the full text is much longer.
- A setup entry is a line from setup on the setup to start route. A helper entry says "X started a
  helper, Y, to <task>" and lights both members.
- A failed entry says the handoff did not go through and the work stayed, with the gate line.
- A note entry is one centered gray line with its text. It matches no filter and lights nothing.
- A refused entry is one compact gray row, "<from> asked you, but nobody could answer, so it went
  on alone.", with the question below it in gray. `RefusedEntry.nobody` holds the question
  (`show.ts`). Hovering it lights the from node, and it matches a member filter on from.
- An open question or approval has the asks style and its tag, and an open approval shows the
  draft. A closed one shows its tag and text.
- An answer is mine. An approved entry is "You approved the draft of X." and the note. A result has
  its gate line and the result box. Any other message from the person is mine, and one from a
  helper has the helper tag.
- Names are buttons, chips show the receivers, and "You to" heads my messages. An entry with
  `everyone` true shows E's one "everyone" chip with the avatar stack.
- A gate line says "passed in X" or "failed", and toggles its output with `aria-expanded`.
- A member filter shows "Only what X sent or got". A route filter shows "Only", a's chip, an
  arrow and b's chip, then the rule, "`cmd` must pass first.", "You approve each handoff.", "A
  question for you." or "No command on this route.", then "Not taken yet", "Taken once" or "Taken
  N times" from `taken`, with ", and N attempt(s) failed" from `failed`, and a period. "Show all"
  clears. An empty filter says "Nothing on this route yet." or "Nothing on this member yet."
- The end line is E's `endLine`. Done says "The run is done. The last message is its result.",
  failed "The run failed. <reason>", and stopped "<reason> Resume starts it again from where it
  stopped." An interrupted run has none, as in E.
- The live line says "X is <now>" from `MemberView.now`, or "X is working", with typing dots that
  stop under reduced motion.
- The end and live lines hide while a filter is on.
- Hovering a row lights its arrow and both members, or its members when it has no route.
- E's joinedBar is not built (decision 15).

### chat/box.tsx, mention.tsx, recipients.ts
- The default receiver is the asker, else the holder unless it is setup, else the first member.
- The To row has the label, the chips, an @ button "Add a member", and "Back to the approval" or
  "Back to your answer" after a switch.
- The placeholder names the chips or says to type @. A closed box says the run is done, or to
  resume it.
- Question mode has "Answer", the asker's chip, "Write to someone else", its placeholder and hint,
  and "Send answer". "Write to someone else" drops the chip and leaves the mode, and "Back to"
  returns.
- Approval mode has the chip, "waits for your approval", "Write to someone else", the note
  placeholder, "Approve runs `cmd` next." when `Need.next` is set, Send back and Approve.
- Message mode hints "Type @ to add a member, or @everyone.", or "⌘Enter sends." in a session, and
  has Send. A send to @everyone shows the toast "Sent to everyone", and no other send shows one.
- Any refused POST, with `Answer.code` not 0, shows its `err` as a toast. A button is disabled
  while its POST is out, and after it the page invalidates the run query.
- An empty send or answer focuses the box. Send back with no note sets the placeholder "Write what
  should change, then send it back."
- `@` at the start or after a space opens the list, except in a session. The list heads "Send to",
  then everyone and each member with its `memberLine`. It filters by prefix and leaves out names
  already picked. Its footer says "Each one you add gets the message."
- A pick removes the typed `@query`. Everyone replaces the chips, and any other pick removes
  everyone. Focus stays in the textarea. The arrows wrap, Enter or Tab picks, and Escape closes
  (decision 37).

### pages/solo-card.tsx, member/card.tsx, end-card.tsx, helper-card.tsx, join.tsx
- A session's one card has the agent, or the program it runs on, then the state line, the last
  text or "Nothing yet.", and the Join actions unless the run ended. The program reads "a plain
  Claude Code session" or "a plain Codex session".
- On a workflow, a member card has the agent's description, setup's "Built in" text or the "No
  agent file" text, then Agent, Model, Session ("a fresh one each turn" when fresh) and "Hands
  to", with the person as "you".
- On a run, Now has E's text for each state, then the last text, Agent ("built in", a link, or
  none), Model, Session, and Helpers as buttons that open their cards.
- A member with no model shows "The program's default model" in its Model row.
- On a phone, "See its messages" closes the sheet, goes to `/runs/$id?member=<name>` and opens the
  Thread tab.
- The Join actions show unless the run ended. Message (none for a helper) sets the box's receiver
  and opens the thread. "Join in app" is enabled in every state but not started. When `Join.can`
  is false it is `aria-disabled` in a Tooltip that shows `why`. Its menu "Open with" lists each
  app with "last used ✓", then "Copy command", which closes the menu and shows the toast "Command
  copied".
- A joined member's card shows only Message. E's "I left the session" is not built (decision 15).
- The done card has the result, or how a handoff to done ends the run.
- The "you" card names who waits, says the box takes the answer, and lists each open need with
  "Approve or send back" or "Answer". With none, it says how a member reaches you.
- The helper card says "helper of X", its Now, the last text or result, the Session id, and Join.
  Its Now is "Done. It sent its result to X.", or "Working on its task." while the helper works.
- A card sits right of its node, else left, else below or above, inside the canvas, and follows
  scroll and resize. At 760 wide or less it is a sheet. The Join menu opens upward when low.

### pages/home.tsx, needs-card.tsx
- The head has "Start a run". Needs you, Running and Finished each have a count, and an empty Needs
  you says "Nothing needs you."
- A needs card has the title link, the project, the avatar and the ask. A question card has its
  placeholder, "Send answer" and "The run goes on as soon as you answer." An approval card has the
  draft, Approve, Send back and "Approve runs `cmd` next."
- A running row says "X is <now>" from `holder.now` and "project, started <ago>". A finished row
  says "project, <status> <ago>" and the result or reason.

### pages/start.tsx, workflow.tsx
- Start's project select lists the known projects with `here` picked, and the worktree hint. The
  sizes are a toggle with E's text for each.
- Session has the prompt and the agent select with "None, a plain Claude Code session". Team has
  the agent chips, "Add an agent", the hint (decision 8) and the brief. The agent select and the
  chips list the user agents and the picked project's agents, and change with the project select
  (decision 34). Workflow has the select, the description, "See its team", and the inputs with
  required and the default. Each input's description is both its placeholder and a hint under
  the field. Start says "Runs in the background. Its page opens."
- A workflow page's head has the name, a disabled Edit with its hint, and the description. Its meta
  has the file, the project or "any", where it works, and the `sous check` result, which counts
  `warnings`. The triage workflow's missing agent file is a warning, so its team still shows.
- On desktop, Details is a side pane headed "Workflow", as in E. The Team and Details tabs show
  only at 760 wide or less. Details has Start with the inputs and "in <project>", or the
  project select (decision 26), the Brief with `{{name}}` marked, the check, Last runs or "No runs
  yet.", and the source with line numbers.

### pages/agent.tsx, avatar-block.tsx, skill.tsx, mcp.tsx
- An agent page's head has an avatar of 36 and a disabled Edit. Its rows are Avatar, Runs on,
  Model, Effort, Tools ("all" or the list), Skills (chips that link, or text), MCP servers (chips,
  or "none") and File, then the Instructions. Used by lists each workflow of `usedBy` with its
  description, or says "No workflow uses it yet. A team of agent names can still start it."
- The avatar block says "shape, color", with ", picked from the name" for a picked key. It shows
  the line in Claude syntax `avatar: { shape: x, color: y }` or Codex syntax
  `avatar = { shape = "x", color = "y" }`, the 5 shapes and 7 colors as swatches with their hint,
  and E's text on where the avatar shows.
- E's list pages of agents, skills and MCP servers are not built. The sidebar holds the lists
  (decision 220).
- A skill page has File and Used by, the agent chips of `usedBy` with their avatars, or "No agent
  lists it. Agents with every skill, such as Codex ones, still load it." Unlike E, Instructions
  then shows SKILL.md's body as a Markdown document, and an agent's Instructions use the same
  document (decisions 180 to 186). An MCP page has Kind,
  Address, Scope, Secrets (the env, or "none") and Used by, the agent chips with their avatars, or
  "No agent lists it."
