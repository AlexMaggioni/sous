// The JSON the page reads from `sous serve`, as section 1 of docs/features/view/DESIGN.md gives
// it. It imports nothing. cli takes these types with `import type ... from "@sous-run/view"`, so
// nothing of the view ships in cli's code. Each comment names the cli source as file and function,
// and "new Bn" names the backend change that makes it.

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
  here: Project; // new B4, the folder sous serve started in
  // new B4, api.ts knownProjects, here first. folderOnly marks a project with no git commit, place.ts
  // hasCommit, where a run can only work in the folder.
  projects: Array<Project & { folderOnly?: true }>;
  runs: RunRow[]; // helpers.ts topRuns, newest first
  userHome: string; // new, home.ts userHome, the person's home folder, so the page shows a path under it as ~/...
  schedules: ScheduleRow[]; // schedules.ts scheduleRows, the entries that are on or held, by next time, held last
  service: boolean; // service.ts, a service file is installed. serve.ts passes it to api.ts homeOf.
  schedulesProblem?: string; // the Problem of a schedule-state.json that cannot be read (decision 62)
}
// schedules.ts Row, its project through api.ts projectOf. A last run that is gone or cannot be read
// is left out, so lastRun.status is a RunStatus.
export interface ScheduleRow {
  project: Project; workflow: string; file?: string; cron?: string;
  state: "on" | "off" | "held"; held?: string; next?: string;
  lastRun?: { id: string; status: RunStatus }; lastSkip?: { at: string; minute: string; reason: string };
}
export interface RunRow {
  id: string; createdAt: string; endedAt?: string; result?: string; reason?: string; // RunRecord
  title: string; what: string; // api.ts titleOf and rowWhat
  status: RunStatus; // show.ts shownStatus
  size: Size;
  project: Project; // new B4, of RunRecord.projectDir
  needsYou: boolean; // the run or one of its helpers needs the person, api.ts groupOf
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
  why?: string; // RunRecord.parent.why of the helper run, the starter's reason
  asks?: string; // new, the helper's last open question that is no approval, which went to its starter
  // api.ts helperRow: workflow when RunRecord.workflow is set, agent when its one member has an agent file
  kind: "session" | "agent" | "workflow";
  workflow?: RunWorkflow; // the helper run's RunRecord.workflow, through api.ts workflowOf
  members: HelperMember[]; // the helper run's members in team order, without setup and the overseer
  place: "worktree" | "folder"; folder: string; // the helper run's RunRecord
  // the helper run's RunRecord.branch, else its starter's, through store.ts sharedBranch, and then
  // sharedBranch is true
  branch?: string; sharedBranch?: true;
}
// A helper's member: its agent's program, and the member's model and effort, else its agent's.
export interface HelperMember { name: string; harness: Program; model?: string; effort?: string }
// RunRecord.workflow. made is new, api.ts workflowOf: the file is in neither .sous/workflows nor the home's workflows.
export interface RunWorkflow { name: string; file: string; made?: true }

export interface Run extends RunRow { // GET /api/runs/<id>
  // RunRecord's fields of the same name
  folder: string; place: "worktree" | "folder"; branch?: string; brief: string; handsOff: boolean;
  workflow?: RunWorkflow; inputs: Record<string, string>;
  limit?: { member: string; until: string }; parent?: { run: string; member: string; name: string; why?: string };
  team?: TeamGraph; // new, api.ts graphOf. None for a session (decision 8).
  members: MemberView[]; // workflow.ts Team.members, setup first
  thread: ThreadEntry[]; // store.ts readThread, through api.ts threadOf
  can: { tell: boolean; stop: boolean; resume: boolean; discard: boolean }; // new, built in api.ts runOf
  schedule?: { project: string; workflow: string; minute: string }; // RunRecord.schedule, the schedule that started it (decision 63)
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
  now?: string; // api.ts liveLine, one string, E's "X is <now>"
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
  by?: { run: string; member: string }; // Message.by: the member whose sous tell wrote it, or on a helper's question sent on, the helper's run and the member that asks. On a helper's brief, its RunRecord.parent run and member, the member whose start call wrote it
}
export interface Check { command: string; code: number; output: string; ms: number } // store.ts CommandResult, command is its run
export interface FailedEntry { kind: "failed"; from: string; to: string; check: Check; at: string } // store.ts FailedCommand
export interface RefusedEntry { kind: "refused"; from: string; nobody: string; starter?: string; at: string } // store.ts Refused, starter on a helper's question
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
  schedule?: WorkflowSchedule; // catalog.ts workflowViewOf, when the file has an on: block and no problem
}
export interface WorkflowSchedule {
  cron: string; said?: string; // workflow.ts OnBlock.schedule, and cron.ts said, none when it has no words for the line
  inputs: Record<string, string>; handsOff: boolean; overseer?: string; // the OnBlock's
  rows: ScheduleRow[]; // schedules.ts rowsFor, the entries whose workflow resolves to this file from their project
  command?: string; // for a home folder's workflow, the command to type in a project (decision 8)
  problem?: string; // the Problem of a schedule-state.json that cannot be read, with rows empty (decision 62)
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
// place, new in dynamic workflows stage 3, wins over the workflow's line, as sous run --place does.
export type StartRequest = { project: string; place?: "worktree" | "folder" } & ( // project is a known project's dir (B5)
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
// POST /schedules, as sous schedule on or off in the project. project is a known project's dir or
// one with an entry in schedule-state.json (decision 65).
export interface ScheduleRequest { project: string; workflow: string; on: boolean }
