import type {
  AgentRow,
  AgentView,
  Avatar,
  Catalog,
  ExitView,
  HarnessRow,
  InputView,
  McpRow,
  McpView,
  Project,
  RunRow,
  SkillRow,
  SkillView,
  StepView,
  WorkflowRow,
  WorkflowView,
} from "@sous-run/sdk";
import type { World } from "./app.tsx";

// E's catalog (mocks/shared/data.js:172-303, and the avatars of e-graph-chat/data-extra.js) as the
// server answers GET /catalog and GET /<kind>/<name>: 3 workflows, 5 agents, 6 skills and 3 MCP
// servers, over the user's home and two projects. The tests spread these values in their own and
// never edit this file.
//
// E's ~/code/<project> is /work/<project>, and E's ~ is /home/me. The server's home is
// /home/me/.sous, so a path under /home/me shows as ~/...

export const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
export const web: Project = { name: "web", dir: "/work/web" };
export const sousProject: Project = { name: "sous", dir: "/work/sous" };
const USER = "/home/me";

/** The avatars of E's agents, from data-extra.js. */
export const avatars: Record<string, Avatar> = {
  implementer: { shape: "blob", color: "sage" },
  reviewer: { shape: "hex", color: "lavender" },
  verifier: { shape: "square", color: "teal" },
  writer: { shape: "drop", color: "rose" },
  "codex-fixer": { shape: "circle", color: "olive" },
};

const NO_TOOLS = { allow: [], deny: [] };

/** The avatar lines of E's agent files, as each file writes it. */
const AVATAR_LINES: Record<string, string> = {
  implementer: "avatar: { shape: blob, color: sage }",
  reviewer: "avatar: { shape: hex, color: lavender }",
  verifier: "avatar: { shape: square, color: teal }",
  writer: "avatar: { shape: drop, color: rose }",
  "codex-fixer": 'avatar = { shape = "circle", color = "olive" }',
};

/** An agent's avatar as GET /agents/<name> answers it: both keys set by its line, so none picked from the name (decision 101). */
const viewAvatar = (name: string): AgentView["avatar"] => ({ ...(avatars[name] as Avatar), picked: { shape: false, color: false }, line: AVATAR_LINES[name] as string });

/** The one line of each of E's workflows, as GET /catalog gives it. */
const DESCRIBE = {
  "implement-ticket": "Implement a ticket until its tests pass and a reviewer approves, verify it, and commit",
  "release-notes": "Draft release notes, get them approved, post them",
  triage: "Read new tickets, start implement-ticket on the clear ones, ask about the rest",
};

/** A workflow that names an agent, as AgentView.usedBy lists it. */
const usedBy = (name: keyof typeof DESCRIBE) => ({ name, description: DESCRIBE[name] });

// ── Agents ─────────────────────────────────────────────────────────────────────────────────────

/** E's five agents, as GET /agents/<name> answers each. writer is web's, the rest the user's. */
export const agentViews: Record<string, AgentView> = {
  implementer: {
    name: "implementer",
    file: `${USER}/.claude/agents/implementer.md`,
    harness: "claude",
    description: "Builds one ticket, tests first, and answers its reviewer until nothing blocks",
    avatar: viewAvatar("implementer"),
    model: "sonnet",
    effort: "medium",
    skills: ["implementing", "writing-tests"],
    mcpServers: ["linear"],
    tools: NO_TOOLS,
    instructions:
      "You build one ticket.\n\n1. Read the ticket and the code it touches.\n2. Write the tests first, and see them fail.\n3. Make them pass. Keep the rest green.\n4. Hand to the reviewer with what you changed and how you checked it.\n\nWhen the reviewer hands back, fix each blocker it names, most important first.",
    problems: [],
    usedBy: [usedBy("implement-ticket")],
  },
  reviewer: {
    name: "reviewer",
    file: `${USER}/.claude/agents/reviewer.md`,
    harness: "claude",
    description: "Reviews one change with a fresh context and says what blocks it",
    avatar: viewAvatar("reviewer"),
    model: "opus",
    effort: "high",
    skills: ["reviewing"],
    mcpServers: [],
    tools: { allow: ["Read", "Grep", "Glob", "Bash(git diff:*)"], deny: [] },
    instructions:
      "You review one change. Read the diff, then the code around each change.\n\nHand back only what blocks the change: a bug, a missing test, a broken contract. Name the file and the line. When nothing blocks, hand it on.",
    problems: [],
    usedBy: [usedBy("implement-ticket")],
  },
  verifier: {
    name: "verifier",
    file: `${USER}/.claude/agents/verifier.md`,
    harness: "claude",
    description: "Tries each case the ticket names on the running result",
    avatar: viewAvatar("verifier"),
    model: "sonnet",
    effort: "low",
    skills: ["qa-proof"],
    mcpServers: [],
    tools: NO_TOOLS,
    instructions: "You prove the ticket works. For each case it names, run it and write what you ran and what it printed.",
    problems: [],
    usedBy: [usedBy("implement-ticket")],
  },
  writer: {
    name: "writer",
    file: `${web.dir}/.claude/agents/writer.md`,
    harness: "claude",
    description: "Writes release notes and short announcements in the project's voice",
    avatar: viewAvatar("writer"),
    model: "sonnet",
    effort: "low",
    skills: ["release-notes"],
    mcpServers: ["slack"],
    tools: { allow: ["Read", "Grep", "Bash(git log:*)", "mcp__slack"], deny: [] },
    instructions: "You write release notes from the git log. Group the changes under New and Fixed. One line per change, in the words a user would use.",
    problems: [],
    usedBy: [usedBy("release-notes")],
  },
  "codex-fixer": {
    name: "codex-fixer",
    file: `${USER}/.codex/agents/codex-fixer.toml`,
    harness: "codex",
    description: "Fixes a failing test with Codex",
    avatar: viewAvatar("codex-fixer"),
    model: "gpt-5.5-codex",
    effort: "medium",
    skills: [],
    mcpServers: [],
    tools: NO_TOOLS,
    instructions: "Find why the test fails, fix the code, not the test.",
    problems: [],
    usedBy: [],
  },
};

/** An agent's row of GET /catalog: its view without the view's own fields, and its avatar alone. */
function agentRowOf(view: AgentView): AgentRow {
  const { name, file, harness, description, avatar, model } = view;
  return { name, file, harness, avatar: { shape: avatar.shape, color: avatar.color }, ...(description ? { description } : {}), ...(model ? { model } : {}) };
}

// ── Workflows ──────────────────────────────────────────────────────────────────────────────────

const exit = (name: string, to: string, when?: string): ExitView => ({ name, to, taken: 0, ...(when ? { when } : {}) });

/** An idle step, as the engine's idleSteps draws a workflow's step: no entries. */
function step(id: string, kind: StepView["kind"], exits: ExitView[], more: Partial<StepView> = {}): StepView {
  return { id, kind, exits, state: "idle", entries: [], ...more };
}

/** An idle agent step of an agent of this catalog, with its avatar, harness, model and effort. */
function agentStep(id: string, agent: string, exits: ExitView[], more: Partial<StepView> = {}): StepView {
  const view = agentViews[agent];
  return step(id, "agent", exits, {
    agent,
    avatar: view ? { shape: view.avatar.shape, color: view.avatar.color } : { shape: "blob", color: "slate" },
    harness: view?.harness ?? "claude",
    ...(view?.model ? { model: view.model } : {}),
    ...(view?.effort ? { effort: view.effort } : {}),
    ...more,
  });
}

const input = (name: string, description: string, more: Partial<InputView> = {}): InputView => ({ name, type: "string", required: false, description, ...more });

export const TRIAGE_WARNING = "the agent triager has no file; it runs as a plain session";

/** The text of E's three workflow files. */
const IMPLEMENT_SOURCE = `description: ${DESCRIBE["implement-ticket"]}
inputs:
  ticket: { type: string, required: true, description: The ticket id or its text }
  test: { type: string, default: pnpm test, description: The command that runs the tests }
steps:
  - id: implement
    agent: implementer
    prompt: Implement {{ticket}}, tests first.
    to: [{ step: review, name: review, when: The tests pass. }]
  - id: review
    agent: reviewer
    max_entries: 3
    prompt: Review the change.
    to: [{ step: implement, name: changes, when: The change needs more work. }, { step: verify, name: ship }]
  - id: verify
    agent: verifier
    prompt: Try each case the ticket names.
    to: [{ step: implement, name: fail, when: A case fails. }, { step: done, name: pass }]
`;
const RELEASE_SOURCE = `description: ${DESCRIBE["release-notes"]}
inputs:
  since: { type: string, required: true, description: The tag to start from }
steps:
  - id: write
    agent: writer
    prompt: Write the release notes for every change since {{since}}.
    to: [{ step: approve, name: ready }]
  - id: approve
    approval: Read the draft.
    to: [{ step: post, name: ship }, { step: write, name: revise, when: The draft needs changes. The note says which. }]
  - id: post
    script: scripts/post-release.sh
    to: [{ step: done, name: posted }]
`;
const TRIAGE_SOURCE = `description: ${DESCRIBE.triage}
inputs:
  team: { type: string, required: true, description: The Linear team key }
steps:
  - id: triage
    agent: triager
    prompt: Read the new tickets of the Linear team {{team}}.
`;

/** E's three workflows, as GET /workflows/<name> answers each. */
export const workflowViews: Record<string, WorkflowView> = {
  "implement-ticket": {
    name: "implement-ticket",
    file: `${billing.dir}/.sous/workflows/implement-ticket.md`,
    description: DESCRIBE["implement-ticket"],
    inputs: [input("ticket", "The ticket id or its text", { required: true }), input("test", "The command that runs the tests", { default: "pnpm test" })],
    problems: [],
    warnings: [],
    steps: [
      agentStep("implement", "implementer", [exit("review", "review", "The tests pass.")]),
      agentStep("review", "reviewer", [exit("changes", "implement", "The change needs more work."), exit("ship", "verify")], { maxEntries: 3 }),
      agentStep("verify", "verifier", [exit("fail", "implement", "A case fails."), exit("pass", "done")]),
    ],
    source: IMPLEMENT_SOURCE,
  },
  "release-notes": {
    name: "release-notes",
    file: `${web.dir}/.sous/workflows/release-notes.md`,
    description: DESCRIBE["release-notes"],
    inputs: [input("since", "The tag to start from", { required: true })],
    problems: [],
    warnings: [],
    steps: [
      agentStep("write", "writer", [exit("ready", "approve")]),
      step("approve", "approval", [exit("ship", "post"), exit("revise", "write", "The draft needs changes. The note says which.")]),
      step("post", "script", [exit("posted", "done")]),
    ],
    source: RELEASE_SOURCE,
  },
  triage: {
    name: "triage",
    file: `${USER}/.sous/workflows/triage.md`,
    description: DESCRIBE.triage,
    inputs: [input("team", "The Linear team key", { required: true })],
    problems: [],
    warnings: [TRIAGE_WARNING],
    steps: [agentStep("triage", "triager", [exit("done", "done")])],
    source: TRIAGE_SOURCE,
  },
};

/** A workflow's row of GET /catalog: its view without the view's own fields, and how many problems and warnings it has. */
function workflowRowOf(view: WorkflowView): WorkflowRow {
  const { problems, warnings, steps: _steps, source: _source, ...row } = view;
  return { ...row, problems: problems.length, warnings: warnings.length };
}

// ── Skills ─────────────────────────────────────────────────────────────────────────────────────

/** A Claude Code skill of the user's, or of `project`. */
function skill(name: string, description: string, body: string, project?: Project): SkillView {
  return { name, file: `${project ? project.dir : USER}/.claude/skills/${name}/SKILL.md`, harness: "claude", description, body: `${body}\n` };
}

/** E's six skills, as GET /skills/<name> answers each. release-notes is web's, the rest the user's. */
export const skillViews: Record<string, SkillView> = {
  implementing: skill(
    "implementing",
    "How the implementer makes a ticket's tests pass and answers review blockers",
    "Make the ticket's tests pass, keep the rest green, and fix each blocker the reviewer names.",
  ),
  "writing-tests": skill(
    "writing-tests",
    "How a ticket's tests are written, labeled and judged",
    "Write each test the ticket lists before the code, and see it fail for the reason the ticket expects.",
  ),
  reviewing: skill("reviewing", "What counts as a blocker in a change, and how to report it", "A blocker is a bug, a missing test or a broken contract. Name the file and the line."),
  "qa-proof": skill(
    "qa-proof",
    "How to prove a case on the running result with a script that reruns",
    "Run each case on the running result with a script, and write what it ran and what it printed.",
  ),
  "release-notes": skill(
    "release-notes",
    "The voice and format of the project's release notes",
    "Group the changes under New and Fixed, one line per change, in the words a user would use.",
    web,
  ),
  "security-review": skill("security-review", "Review the pending changes for security problems", "Read the pending changes for injection, leaked secrets and missing checks on input."),
};

// ── MCP servers ────────────────────────────────────────────────────────────────────────────────

/** E's three servers, as GET /mcp/<name> answers each. slack is web's, the rest the user's. */
export const mcpViews: Record<string, McpView> = {
  linear: { name: "linear", file: `${USER}/.claude.json`, harness: "claude", kind: "http", address: "https://mcp.linear.app/mcp" },
  slack: { name: "slack", file: `${web.dir}/.mcp.json`, harness: "claude", kind: "stdio", address: "npx @slack/mcp-server" },
  github: { name: "github", file: `${USER}/.claude.json`, harness: "claude", kind: "http", address: "https://api.githubcopilot.com/mcp/" },
};

// ── The catalogs ───────────────────────────────────────────────────────────────────────────────

/** Claude Code and Codex, both ready. */
export const harnesses: HarnessRow[] = [
  { name: "claude", ready: true, version: "2.1.0", models: ["opus", "sonnet", "haiku"], efforts: ["low", "medium", "high"] },
  { name: "codex", ready: true, version: "0.80.0", models: ["gpt-5.5-codex"], efforts: ["low", "medium", "high"] },
];

/** Whose each thing of the catalog is: the project's dir, or the user's when a name is not here. */
const OWNERS: Record<string, string> = {
  "workflows/implement-ticket": billing.dir,
  "workflows/release-notes": web.dir,
  "agents/writer": web.dir,
  "skills/release-notes": web.dir,
  "mcp/slack": web.dir,
};

type Kind = "workflows" | "agents" | "skills" | "mcp";

const VIEWS: Record<Kind, Record<string, { name: string }>> = { workflows: workflowViews, agents: agentViews, skills: skillViews, mcp: mcpViews };

const rowOf: Record<Kind, (view: never) => unknown> = {
  workflows: workflowRowOf as (view: never) => unknown,
  agents: agentRowOf as (view: never) => unknown,
  skills: (({ body: _body, ...row }: SkillView) => row) as (view: never) => unknown,
  mcp: (({ address: _address, ...row }: McpView) => row) as (view: never) => unknown,
};

/** The things of a kind a run in `dir` can use, or with "" a run of the user's: the user's and that project's own. */
function thingsOf(kind: Kind, dir: string): Array<{ name: string }> {
  return Object.values(VIEWS[kind]).filter((view) => {
    const owner = OWNERS[`${kind}/${view.name}`];
    return owner === undefined || owner === dir;
  });
}

/** GET /catalog[?project=<dir>]: the user's things, with that project's own beside them. */
export function catalogOf(dir = ""): Catalog {
  const rows = (kind: Kind) => thingsOf(kind, dir).map((view) => rowOf[kind](view as never));
  return {
    harnesses,
    workflows: rows("workflows") as WorkflowRow[],
    agents: rows("agents") as AgentRow[],
    skills: rows("skills") as SkillRow[],
    mcp: rows("mcp") as McpRow[],
  };
}

/** The path after /api/v1 of a detail read, with ?project=<dir> for a project, as the SDK writes it. */
export const detailPath = (kind: string, name: string, dir?: string) =>
  `/${kind}/${encodeURIComponent(name)}${dir ? `?project=${encodeURIComponent(dir)}` : ""}`;

/** The three projects of E, billing-api first. */
export const projects: Project[] = [billing, web, sousProject];

/**
 * A detail read's answer in `dir`, "" for the user's. An agent's usedBy holds only the workflows a
 * run there can use, as the server's does: the user's and that project's own.
 */
function viewIn(kind: Kind, view: { name: string }, dir: string): unknown {
  if (kind !== "agents") return view;
  const agent = view as AgentView;
  const seen = new Set(thingsOf("workflows", dir).map((one) => one.name));
  return { ...agent, usedBy: agent.usedBy.filter((one) => seen.has(one.name)) };
}

/**
 * Each detail read and its answer: a user's thing with no project and with each project, as the
 * server falls back to the user's, and a project's thing with its own project only.
 */
function details(): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  for (const kind of Object.keys(VIEWS) as Kind[]) {
    for (const view of Object.values(VIEWS[kind])) {
      const owner = OWNERS[`${kind}/${view.name}`];
      if (owner === undefined) paths[detailPath(kind, view.name)] = viewIn(kind, view, "");
      for (const project of projects) if (owner === undefined || owner === project.dir) paths[detailPath(kind, view.name, project.dir)] = viewIn(kind, view, project.dir);
    }
  }
  return paths;
}

/** The world of E's catalog: its three projects, the catalog of each and of the user, every detail, and these runs. */
export function catalogWorld(runs: RunRow[] = []): World {
  return {
    runs,
    projects,
    catalogs: Object.fromEntries([["", catalogOf()], ...projects.map((project) => [project.dir, catalogOf(project.dir)])]),
    details: details(),
  };
}
