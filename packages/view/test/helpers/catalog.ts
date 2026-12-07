import type {
  AgentChip,
  AgentRow,
  AgentView,
  Avatar,
  Color,
  Home,
  InputSpec,
  McpConfig,
  McpRow,
  McpView,
  Project,
  RouteView,
  Shape,
  SkillRow,
  SkillView,
  TeamGraph,
  UsedBy,
  WorkflowMember,
  WorkflowRow,
  WorkflowView,
} from "../../src/api/contract.ts";
import { runs } from "./runs.ts";

// E's catalog (mocks/shared/data.js:172-303, and the avatars of e-graph-chat/data-extra.js) as
// sous serve answers GET /api/<kind> and /api/<kind>/<name>: 3 workflows, 5 agents, 6 skills and 3
// MCP servers. The lanes spread these values in their own tests and never edit this file.
//
// E's ~/code/<project> is /work/<project>, as helpers/runs.ts has it, and E's ~ is /home/me. The
// sous home is /home/me/.sous. catalogHome's userHome is /home/me, so a path under it shows as ~/...

export const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
export const web: Project = { name: "web", dir: "/work/web" };
export const sousProject: Project = { name: "sous", dir: "/work/sous" };
const USER = "/home/me";

/** /api/home with E's three projects, billing-api here (G5), no runs, and E's ~ as the home folder. */
export const catalogHome: Home = { version: "0.9.0", here: billing, projects: [billing, web, sousProject], runs: [], userHome: USER, schedules: [], service: false };

const set = (shape: Shape, color: Color): Avatar => ({ shape, color, picked: { shape: false, color: false } });

/** The avatars of E's agents, from data-extra.js, and triager's, which pickAvatar("triager") gives. */
export const avatars: Record<string, Avatar> = {
  implementer: set("blob", "sage"),
  reviewer: set("hex", "lavender"),
  verifier: set("square", "teal"),
  writer: set("drop", "rose"),
  "codex-fixer": set("circle", "olive"),
  triager: { shape: "blob", color: "slate", picked: { shape: true, color: true } },
};

const chip = (name: string, project?: Project): AgentChip => ({ name, avatar: avatars[name] as Avatar, ...(project ? { project } : {}) });

const DESCRIBE = {
  "implement-ticket": "Implement a ticket until its tests pass and a reviewer approves, verify it, and commit",
  "release-notes": "Draft release notes, get them approved, post them",
  triage: "Read new tickets, start implement-ticket on the clear ones, ask about the rest",
};

// ── Agents ─────────────────────────────────────────────────────────────────────────────────────

const usedBy = (name: keyof typeof DESCRIBE, project?: Project): UsedBy => ({ name, description: DESCRIBE[name], ...(project ? { project } : {}) });

/** E's five agents, as GET /api/agents/<name> answers each. */
export const agentViews: Record<string, AgentView> = {
  implementer: {
    name: "implementer",
    program: "claude",
    file: `${USER}/.claude/agents/implementer.md`,
    description: "Builds one ticket, tests first, and answers its reviewer until nothing blocks",
    avatar: avatars.implementer as Avatar,
    model: "sonnet",
    effort: "medium",
    usedBy: [usedBy("implement-ticket", billing)],
    skills: ["implementing", "writing-tests"],
    mcpServers: ["linear"],
    avatarLine: "avatar: { shape: blob, color: sage }",
    instructions:
      "You build one ticket.\n\n1. Read the ticket and the code it touches.\n2. Write the tests first, and see them fail.\n3. Make them pass. Keep the rest green.\n4. Hand to the reviewer with what you changed and how you checked it.\n\nWhen the reviewer hands back, fix each blocker it names, most important first.",
    problems: [],
  },
  reviewer: {
    name: "reviewer",
    program: "claude",
    file: `${USER}/.claude/agents/reviewer.md`,
    description: "Reviews one change with a fresh context and says what blocks it",
    avatar: avatars.reviewer as Avatar,
    model: "opus",
    effort: "high",
    usedBy: [usedBy("implement-ticket", billing)],
    tools: { allow: ["Read", "Grep", "Glob", "Bash(git diff:*)"] },
    skills: ["reviewing"],
    mcpServers: [],
    avatarLine: "avatar: { shape: hex, color: lavender }",
    instructions:
      "You review one change. Read the diff, then the code around each change.\n\nHand back only what blocks the change: a bug, a missing test, a broken contract. Name the file and the line. When nothing blocks, hand it on.",
    problems: [],
  },
  verifier: {
    name: "verifier",
    program: "claude",
    file: `${USER}/.claude/agents/verifier.md`,
    description: "Tries each case the ticket names on the running result",
    avatar: avatars.verifier as Avatar,
    model: "sonnet",
    effort: "low",
    usedBy: [usedBy("implement-ticket", billing)],
    skills: ["qa-proof"],
    mcpServers: [],
    avatarLine: "avatar: { shape: square, color: teal }",
    instructions: "You prove the ticket works. For each case it names, run it and write what you ran and what it printed.",
    problems: [],
  },
  writer: {
    name: "writer",
    program: "claude",
    file: `${web.dir}/.claude/agents/writer.md`,
    project: web,
    description: "Writes release notes and short announcements in the project's voice",
    avatar: avatars.writer as Avatar,
    model: "sonnet",
    effort: "low",
    usedBy: [usedBy("release-notes", web)],
    tools: { allow: ["Read", "Grep", "Bash(git log:*)", "mcp__slack"] },
    skills: ["release-notes"],
    mcpServers: ["slack"],
    avatarLine: "avatar: { shape: drop, color: rose }",
    instructions: "You write release notes from the git log. Group the changes under New and Fixed. One line per change, in the words a user would use.",
    problems: [],
  },
  "codex-fixer": {
    name: "codex-fixer",
    program: "codex",
    file: `${USER}/.codex/agents/codex-fixer.toml`,
    description: "Fixes a failing test with Codex",
    avatar: avatars["codex-fixer"] as Avatar,
    model: "gpt-5.5-codex",
    effort: "medium",
    usedBy: [],
    mcpServers: [],
    avatarLine: 'avatar = { shape = "circle", color = "olive" }',
    instructions: "Find why the test fails, fix the code, not the test.",
    problems: [],
  },
};

/** An agent's row of GET /api/agents: its view without the view's own fields. */
function agentRowOf(name: string): AgentRow | undefined {
  const view = agentViews[name];
  if (!view) return undefined;
  const { tools: _tools, skills: _skills, mcpServers: _mcp, avatarLine: _line, instructions: _text, problems: _problems, ...row } = view;
  return row;
}

/** GET /api/agents: E's five agents, in E's order. */
export const agentRows: AgentRow[] = Object.keys(agentViews).map((name) => agentRowOf(name) as AgentRow);

// ── Workflows ──────────────────────────────────────────────────────────────────────────────────

const route = (from: string, to: string, more: Partial<RouteView> = {}): RouteView => ({
  from,
  to,
  approval: false,
  next: false,
  taken: 0,
  failed: 0,
  last: false,
  failLast: false,
  ...more,
});

const team = (start: string, members: string[], routes: RouteView[], asked: string[]): TeamGraph => ({ start, members, routes, asked });


const TRIAGE_WARNING = "the agent triager has no file; it runs as a plain session";

/** A workflow member of an agent of this catalog, or of none when it has no agent file. */
function member(name: string, to: string[], more: Partial<WorkflowMember> = {}): WorkflowMember {
  const agent = agentRowOf(name);
  return {
    member: name,
    agent: name,
    avatar: avatars[name] as Avatar,
    agentFile: agent !== undefined,
    ...(agent?.description ? { description: agent.description } : {}),
    ...(agent?.model ? { model: agent.model } : {}),
    ...(agent?.effort ? { effort: agent.effort } : {}),
    fresh: false,
    setup: false,
    to,
    ...more,
  };
}

const input = (name: string, description: string, more: Partial<InputSpec> = {}): InputSpec => ({ name, type: "string", required: false, description, ...more });

const IMPLEMENT_SOURCE =
  '---\nname: implement-ticket\ndescription: Implement a ticket until its tests pass and a reviewer approves, verify it, and commit\ninputs:\n  ticket: { type: string, required: true, description: The ticket id or its text }\n  test: { type: string, default: pnpm test, description: The command that runs the tests }\nplace: worktree\nstart: implementer\nteam:\n  implementer:\n    to:\n      reviewer: { run: "{{test}}" }\n  reviewer:\n    fresh: true\n    to: [implementer, verifier]\n  verifier:\n    to:\n      implementer: {}\n      done: { run: scripts/commit.sh }\n---\nImplement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change\nand hands back what must change. The verifier tries each case the ticket names.\n';
const RELEASE_SOURCE =
  "---\nname: release-notes\ndescription: Draft release notes, get them approved, post them\ninputs:\n  since: { type: string, required: true, description: The tag to start from }\nplace: folder\nstart: writer\nteam:\n  writer:\n    to:\n      person: { approval: true }\n      done: { run: scripts/post-release.sh }\n---\nWrite the release notes for every change since {{since}}. Hand the draft to the person for\napproval, then post it to #releases.\n";
const TRIAGE_SOURCE =
  "---\nname: triage\ndescription: Read new tickets, start implement-ticket on the clear ones, ask about the rest\ninputs:\n  team: { type: string, required: true, description: The Linear team key }\nplace: folder\nstart: triager\nteam:\n  triager:\n    to:\n      person: {}\n      done: {}\n---\nRead the new tickets of the Linear team {{team}}. Start implement-ticket on each clear one. Ask the\nperson about the rest, one question per ticket.\n";

/** The body of a workflow file: what follows its front matter. */
const briefOf = (source: string) => source.slice(source.indexOf("\n---\n") + 5);

/** E's three workflows, as GET /api/workflows/<name> answers each. */
export const workflowViews: Record<string, WorkflowView> = {
  "implement-ticket": {
    name: "implement-ticket",
    file: `${billing.dir}/.sous/workflows/implement-ticket.md`,
    project: billing,
    description: DESCRIBE["implement-ticket"],
    members: [
      member("implementer", ["reviewer"]),
      member("reviewer", ["implementer", "verifier"], { fresh: true }),
      member("verifier", ["implementer", "done"]),
    ],
    problems: [],
    warnings: [],
    lastRun: { id: "r-7k2m", status: "waiting", at: "2026-12-05T09:00:00.000Z" },
    inputs: [input("ticket", "The ticket id or its text", { required: true }), input("test", "The command that runs the tests", { default: "pnpm test" })],
    place: "worktree",
    copy: [],
    brief: briefOf(IMPLEMENT_SOURCE),
    team: team(
      "implementer",
      ["implementer", "reviewer", "verifier"],
      [
        route("implementer", "reviewer", { run: "{{test}}" }),
        route("reviewer", "implementer"),
        route("reviewer", "verifier"),
        route("verifier", "implementer"),
        route("verifier", "done", { run: "scripts/commit.sh" }),
      ],
      [],
    ),
    runs: [runs["r-7k2m"], runs["r-3f9a"]].filter((run) => run !== undefined),
    source: IMPLEMENT_SOURCE,
  },
  "release-notes": {
    name: "release-notes",
    file: `${web.dir}/.sous/workflows/release-notes.md`,
    project: web,
    description: DESCRIBE["release-notes"],
    members: [member("writer", ["person", "done"])],
    problems: [],
    warnings: [],
    inputs: [input("since", "The tag to start from", { required: true })],
    place: "folder",
    copy: [],
    brief: briefOf(RELEASE_SOURCE),
    team: team("writer", ["writer"], [route("writer", "person", { approval: true }), route("writer", "done", { run: "scripts/post-release.sh" })], ["writer"]),
    runs: [],
    source: RELEASE_SOURCE,
  },
  triage: {
    name: "triage",
    file: `${USER}/.sous/workflows/triage.md`,
    description: DESCRIBE.triage,
    members: [member("triager", ["person", "done"])],
    problems: [],
    warnings: [TRIAGE_WARNING],
    inputs: [input("team", "The Linear team key", { required: true })],
    place: "folder",
    copy: [],
    brief: briefOf(TRIAGE_SOURCE),
    team: team("triager", ["triager"], [route("triager", "person"), route("triager", "done")], ["triager"]),
    runs: [],
    source: TRIAGE_SOURCE,
  },
};

/** A workflow's row of GET /api/workflows: its view without the view's own fields. */
function rowOf(view: WorkflowView): WorkflowRow {
  const { members, inputs: _inputs, place: _place, copy: _copy, brief: _brief, team: _team, runs: _runs, source: _source, ...row } = view;
  return { ...row, members: members.map(({ member: name, agent, avatar }) => ({ member: name, agent, avatar })) };
}

/** GET /api/workflows: E's three workflows, in E's order. */
export const workflowRows: WorkflowRow[] = Object.values(workflowViews).map(rowOf);

// ── Skills ─────────────────────────────────────────────────────────────────────────────────────

/** A skill of the user's, or of `project`, with the agents that list it. */
function skill(name: string, description: string, body: string, users: AgentChip[], project?: Project): SkillView {
  const root = project ? project.dir : USER;
  return { name, description, file: `${root}/.claude/skills/${name}/SKILL.md`, ...(project ? { project } : {}), program: "claude", usedBy: users, body: `${body}\n` };
}

/** E's six skills, as GET /api/skills/<name> answers each. */
export const skillViews: Record<string, SkillView> = {
  implementing: skill(
    "implementing",
    "How the implementer makes a ticket's tests pass and answers review blockers",
    "Make the ticket's tests pass, keep the rest green, and fix each blocker the reviewer names.",
    [chip("implementer")],
  ),
  "writing-tests": skill(
    "writing-tests",
    "How a ticket's tests are written, labeled and judged",
    "Write each test the ticket lists before the code, and see it fail for the reason the ticket expects.",
    [chip("implementer")],
  ),
  reviewing: skill("reviewing", "What counts as a blocker in a change, and how to report it", "A blocker is a bug, a missing test or a broken contract. Name the file and the line.", [chip("reviewer")]),
  "qa-proof": skill(
    "qa-proof",
    "How to prove a case on the running result with a script that reruns",
    "Run each case on the running result with a script, and write what it ran and what it printed.",
    [chip("verifier")],
  ),
  "release-notes": skill(
    "release-notes",
    "The voice and format of the project's release notes",
    "Group the changes under New and Fixed, one line per change, in the words a user would use.",
    [chip("writer", web)],
    web,
  ),
  "security-review": skill("security-review", "Review the pending changes for security problems", "Read the pending changes for injection, leaked secrets and missing checks on input.", []),
};

/** GET /api/skills: E's six skills, in E's order. */
export const skillRows: SkillRow[] = Object.values(skillViews).map(({ body: _body, ...row }) => row);

// ── MCP servers ────────────────────────────────────────────────────────────────────────────────

const userClaude = (kind: McpConfig["kind"], address: string): McpConfig => ({
  program: "claude",
  scope: "user",
  file: `${USER}/.claude/.claude.json`,
  kind,
  address,
  env: {},
  headers: {},
});

/** E's three servers, as GET /api/mcp/<name> answers each. */
export const mcpViews: Record<string, McpView> = {
  linear: { name: "linear", configs: [userClaude("http", "https://mcp.linear.app/mcp")], usedBy: [chip("implementer")] },
  slack: {
    name: "slack",
    configs: [
      {
        program: "claude",
        scope: "project",
        project: web,
        file: `${web.dir}/.mcp.json`,
        kind: "stdio",
        address: "npx @slack/mcp-server",
        env: { SLACK_TOKEN: "xoxb-••••••••" },
        headers: {},
      },
    ],
    usedBy: [chip("writer", web)],
  },
  github: { name: "github", configs: [userClaude("http", "https://api.githubcopilot.com/mcp/")], usedBy: [] },
};

/** GET /api/mcp: E's three servers, in E's order. */
export const mcpRows: McpRow[] = Object.values(mcpViews).map(({ usedBy: _usedBy, ...row }) => row);

// ── Paths ──────────────────────────────────────────────────────────────────────────────────────

/** The path of a detail read, with ?project=<dir> for a project's file, as queries.ts asks. */
export const detailPath = (kind: string, name: string, project?: Project) =>
  `/api/${kind}/${encodeURIComponent(name)}${project ? `?project=${encodeURIComponent(project.dir)}` : ""}`;

/**
 * Each GET of the catalog and its body, for openAt's gets: the four lists, and each view at its
 * path with no search and at its path with ?project=<dir> for a project's file, or ?project=~ for
 * a user's file, as the sidebar's rows link.
 */
export function catalogPaths(): Record<string, unknown> {
  const paths: Record<string, unknown> = {
    "/api/workflows": workflowRows,
    "/api/agents": agentRows,
    "/api/skills": skillRows,
    "/api/mcp": mcpRows,
  };
  const views: Array<[string, Record<string, { name: string; project?: Project }>]> = [
    ["workflows", workflowViews],
    ["agents", agentViews],
    ["skills", skillViews],
  ];
  for (const [kind, each] of views) {
    for (const view of Object.values(each)) {
      paths[detailPath(kind, view.name)] = view;
      paths[view.project ? detailPath(kind, view.name, view.project) : `${detailPath(kind, view.name)}?project=~`] = view;
    }
  }
  for (const view of Object.values(mcpViews)) paths[detailPath("mcp", view.name)] = view;
  return paths;
}
