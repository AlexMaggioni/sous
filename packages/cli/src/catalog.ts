// The catalog the Build pages read: the workflows, agents, skills and MCP servers of each known
// project and of the user's own folders, read again at each GET, as section 4 of
// docs/features/view/DESIGN.md lists them. A project row names its project. A user row has none.
//
// The first file of a name in a place wins. A workflow's member uses its project's agent of that
// name, else the user's, in resolveAgent's order, and a user workflow uses the user's. A file that
// does not parse is still a row, with its problem. A workflow's source, an agent's instructions
// and a skill's body come through redactKnownCredentials (decision 25). An MCP server is one row
// for its name, with a config for each file that has it, and a config file that does not parse
// gives no config.

import type { AgentChip, AgentRow, AgentView, InputSpec, McpConfig, McpRow, McpView, MemberAvatar, Program, Project, RunRow, ScheduleRow, SkillRow, SkillView, UsedBy, WorkflowMember, WorkflowRow, WorkflowSchedule, WorkflowView } from "@sous-run/view";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createHarness, type Harness } from "@sous-run/harnesses";
import { parse as parseToml } from "smol-toml";
import { projectHasAgent, readAgentFile, serverNames, splitFrontmatter, type Read } from "./agents.js";
import { graphOf, knownProjects, projectOf, runRow, scheduleRowOf } from "./api.js";
import { pickAvatar } from "./avatar.js";
import { said } from "./cron.js";
import { Problem } from "./errors.js";
import { topRuns } from "./helpers.js";
import { memberMark, userHome, type HomePaths } from "./home.js";
import { topOf } from "./place.js";
import { redactKnownCredentials, redactText } from "./redact.js";
import { rowsFor } from "./schedules.js";
import { EFFORTS, PROGRAM_NAMES } from "./settings.js";
import { shownStatus } from "./show.js";
import { listRuns, readRecord, runPaths, type RunPaths, type RunRecord } from "./store.js";
import { addSetup, findWorkflow, parseWorkflow, SETUP, workflowNames, type OnBlock, type Team, type Workflow } from "./workflow.js";

/** How many of a workflow's runs its page lists. */
const RUNS_SHOWN = 5;

/** The places of a GET: the serve folder's project, then each other known project by name, then the user's folders, which have no project. */
interface Places {
  here: Project;
  projects: Project[];
}

const placesOf = (home: HomePaths, cwd: string): Places => {
  const records = topRuns(home).flatMap((run) => readRecord(run) ?? []);
  return { here: projectOf(cwd), projects: knownProjects(home, projectOf(cwd), records) };
};

/** A place's order in the lists: the projects in turn, then the user's. */
const orderOf = (places: Places, project: Project | undefined) => (project ? places.projects.findIndex((one) => one.dir === project.dir) : places.projects.length);

/** The rows by name, then by place. */
function sorted<T extends { name: string; project?: Project }>(places: Places, rows: T[]): T[] {
  return rows.sort((a, b) => a.name.localeCompare(b.name) || orderOf(places, a.project) - orderOf(places, b.project));
}

/** The ?project of the user's row. A project's dir is an absolute path, so it is never "~". */
const USER_PLACE = "~";

/**
 * The row of a detail page. ?project=~ takes the user's row, or none when the user has no row of
 * that name. Any other ?project takes that project's row, else the user's, and a dir no known
 * project has gives none. Without ?project, as a typed URL has it, the serve folder's row, else the
 * user's, else the first other project's by name. `key` is what a row is known by, its name unless
 * the caller says otherwise.
 */
function pickRow<T extends { name: string; project?: Project }>(
  places: Places,
  rows: T[],
  name: string,
  project: string | undefined,
  key: (row: T) => string = (row) => row.name,
): T | undefined {
  const named = rows.filter((row) => key(row) === name);
  const user = named.find((row) => !row.project);
  if (project === USER_PLACE) return user;
  if (project !== undefined) return named.find((row) => row.project?.dir === project) ?? (places.projects.some((one) => one.dir === project) ? user : undefined);
  return named.find((row) => row.project?.dir === places.here.dir) ?? user ?? named[0];
}

/** The files of a folder, by name, or none when it is not there. */
function filesOf(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/** Whether a path is a file. A folder named like an agent file is not one, and reading it would throw. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Folders by their real path, each once, so a config folder that is ~/.claude is read once. */
function once<T extends { dir: string }>(folders: T[]): T[] {
  const seen = new Set<string>();
  return folders.filter(({ dir }) => {
    let real = resolve(dir);
    try {
      real = realpathSync(dir);
    } catch {
      // A folder that is not there keeps its path.
    }
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** A list line: a YAML or TOML list of names, or names split by commas. */
function names(value: unknown): string[] | undefined {
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return undefined;
}

const keep = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T;

// Agents.

/** An agent file of a place, read. read is undefined when the file does not parse, and problem says why. */
interface Agent {
  name: string;
  program: Program;
  file: string;
  project?: Project;
  read?: Read;
  problem?: string;
  description?: string;
  skills?: string[];
  mcpServers: string[];
  avatarLine?: string;
}

/** The lines the session does not take, shown only (B2): description, skills, the MCP servers and the avatar line as written. */
function linesOf(file: string, program: Program): Pick<Agent, "description" | "skills" | "mcpServers" | "avatarLine"> {
  const source = readFileSync(file, "utf8");
  if (program === "claude") {
    const { data } = splitFrontmatter(source);
    const front = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? "";
    const line = front.split(/\r?\n/).find((one) => /^avatar\s*:/.test(one));
    return { description: text(data.description), skills: names(data.skills), mcpServers: serverNames(data.mcpServers), avatarLine: line?.trimEnd() };
  }
  let data: Record<string, unknown> = {};
  try {
    data = record(parseToml(source));
  } catch {
    // readAgentFile names the problem.
  }
  const top = source.split(/\r?\n/);
  const tables = top.findIndex((one) => /^\s*\[/.test(one));
  const line = (tables < 0 ? top : top.slice(0, tables)).find((one) => /^avatar\s*=/.test(one));
  return { description: text(data.description), skills: names(data.skills), mcpServers: Object.keys(record(data.mcp_servers)), avatarLine: line?.trimEnd() };
}

function loadAgent(name: string, program: Program, file: string, project: Project | undefined): Agent {
  const lines = linesOf(file, program);
  try {
    return { name, program, file, project, read: readAgentFile(file), ...lines };
  } catch (error) {
    return { name, program, file, project, problem: (error as Error).message, ...lines };
  }
}

/** The agent folders of a place, in resolveAgent's order: the Markdown folders, then the TOML ones. */
function agentFolders(project: Project | undefined): Array<{ dir: string; program: Program }> {
  if (project) {
    return [
      { dir: join(project.dir, ".claude", "agents"), program: "claude" },
      { dir: join(project.dir, ".codex", "agents"), program: "codex" },
    ];
  }
  const home = userHome();
  const moved = createHarness("claude").login().value;
  return once([
    ...(moved ? [{ dir: join(moved, "agents"), program: "claude" as const }] : []),
    { dir: join(home, ".claude", "agents"), program: "claude" },
    { dir: join(home, ".codex", "agents"), program: "codex" },
  ]);
}

/** Each place's agents by name, the first file of a name winning. The user's are under "". */
type Agents = Map<string, Map<string, Agent>>;

const placeKey = (project: Project | undefined) => project?.dir ?? "";

function agentsOf(places: Places): Agents {
  const agents: Agents = new Map();
  for (const project of [...places.projects, undefined]) {
    const found = new Map<string, Agent>();
    for (const { dir, program } of agentFolders(project)) {
      const ending = program === "claude" ? ".md" : ".toml";
      for (const entry of filesOf(dir)) {
        const name = basename(entry, ending);
        if (!entry.endsWith(ending) || !name || found.has(name) || !isFile(join(dir, entry))) continue;
        found.set(name, loadAgent(name, program, join(dir, entry), project));
      }
    }
    agents.set(placeKey(project), found);
  }
  return agents;
}

/** The agent a workflow member of this place uses: resolveAgent's Markdown folders, project first, then its TOML folders. */
function agentFor(agents: Agents, project: Project | undefined, name: string): Agent | undefined {
  const own = project ? agents.get(placeKey(project))?.get(name) : undefined;
  const user = agents.get("")?.get(name);
  return [own, user].find((one) => one?.program === "claude") ?? own ?? user;
}

const avatarOf = (agent: Agent | undefined, name: string) => agent?.read?.agent.avatar ?? pickAvatar(name);

function agentRowOf(agent: Agent, usedBy: UsedBy[]): AgentRow {
  const resolved = agent.read?.agent;
  return keep({
    name: agent.name,
    program: agent.program,
    file: agent.file,
    project: agent.project,
    description: agent.description,
    avatar: avatarOf(agent, agent.name),
    model: resolved?.model,
    effort: resolved?.effort,
    usedBy,
  });
}

// Workflows.

/** A workflow file of a place, parsed. */
interface Flow {
  name: string;
  file: string;
  project?: Project;
  source: string;
  workflow?: Workflow;
  problems: string[];
}

function flowsOf(home: HomePaths, places: Places): Flow[] {
  const flows: Flow[] = [];
  for (const project of [...places.projects, undefined]) {
    const dir = project ? join(project.dir, ".sous", "workflows") : home.workflows;
    const seen = new Set<string>();
    for (const entry of filesOf(dir)) {
      const file = join(dir, entry);
      if (!entry.endsWith(".md") || !isFile(file)) continue;
      let source: string;
      try {
        source = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const { workflow, problems } = parseWorkflow(source, file);
      const name = workflow?.name ?? basename(entry, ".md");
      if (seen.has(name)) continue;
      seen.add(name);
      flows.push(keep({ name, file, project, source, workflow, problems }));
    }
  }
  return flows;
}

const memberNames = (team: Team) => Object.keys(team.members);
const agentName = (team: Team, member: string) => team.members[member]!.agent ?? member;

/** The workflows with a member whose agent is this one. */
function usedByOf(agent: Agent, flows: Flow[], agents: Agents): UsedBy[] {
  return flows
    .filter(({ workflow, project }) => workflow && memberNames(workflow.team).some((member) => agentFor(agents, project, agentName(workflow.team, member)) === agent))
    .map(({ name, workflow, project }) => keep({ name, description: workflow?.description, project }));
}

/** Each member's agent problems, and each member with no agent file. The team stays. */
function warningsOf(flow: Flow, agents: Agents): string[] {
  if (!flow.workflow) return [];
  const { team } = flow.workflow;
  const warnings = memberNames(team).flatMap((member) => {
    const agent = agentFor(agents, flow.project, agentName(team, member));
    if (!agent) return [`The member ${member} has no agent file ${agentName(team, member)}, so it runs as a plain Claude Code session.`];
    return agent.problem !== undefined ? [agent.problem] : agent.read!.problems;
  });
  return [...new Set(warnings)];
}

/** The runs of each workflow file, newest first. */
function runsByFile(home: HomePaths): Map<string, Array<{ run: RunPaths; record: RunRecord }>> {
  const byFile = new Map<string, Array<{ run: RunPaths; record: RunRecord }>>();
  for (const id of listRuns(home)) {
    const run = runPaths(home, id);
    const record = readRecord(run);
    if (!record?.workflow) continue;
    const file = resolve(record.workflow.file);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file)!.push({ run, record });
  }
  return byFile;
}

function workflowRowOf(flow: Flow, agents: Agents, runs: Array<{ record: RunRecord }>): WorkflowRow {
  const team = flow.workflow?.team;
  const members: MemberAvatar[] = team
    ? memberNames(team).map((member) => {
        const agent = agentName(team, member);
        return { member, agent, avatar: avatarOf(agentFor(agents, flow.project, agent), agent) };
      })
    : [];
  const last = runs[0]?.record;
  return keep({
    name: flow.name,
    file: flow.file,
    project: flow.project,
    description: flow.workflow?.description,
    members,
    problems: flow.problems,
    warnings: warningsOf(flow, agents),
    lastRun: last ? { id: last.id, status: shownStatus(last), at: last.createdAt } : undefined,
  });
}

/** The team the run would have: setup first when the place is worktree and the project, or the serve folder for a user workflow, is git and has a setup agent, as runs.ts launchRun adds it. */
function teamOf(workflow: Workflow, dir: string): Team {
  const team: Team = { start: workflow.team.start, members: { ...workflow.team.members } };
  if (workflow.place === "worktree" && topOf(dir) !== undefined && !Object.hasOwn(team.members, SETUP) && projectHasAgent(SETUP, dir)) addSetup(team);
  return team;
}

/** A path by its real path, or resolved when it is not there, so a link and its target compare equal. */
function realOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Whether the flow's file is in the home's workflows folder. It is the user's, or a project's whose
 * .sous/workflows is that folder, as the home folder's project is under the service with the
 * default SOUS_HOME (decision 72).
 */
const inHomeWorkflows = (home: HomePaths, flow: Flow) => !flow.project || realOf(dirname(flow.file)) === realOf(home.workflows);

/**
 * The schedule of a workflow whose file has an on: block and no problem: the block, said's words
 * for its cron line, and the entries whose workflow resolves to this file from their project. A
 * home folder's workflow gets the command to type in a project (decision 8), wherever it is read
 * from (decision 72). A schedule-state.json that cannot be read gives no rows and its problem.
 */
function scheduleOf(home: HomePaths, flow: Flow, on: OnBlock): WorkflowSchedule {
  let rows: ScheduleRow[] = [];
  let problem: string | undefined;
  try {
    rows = rowsFor(home, flow.file, new Date()).map(scheduleRowOf);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    problem = error.message;
  }
  const command = inHomeWorkflows(home, flow) ? `sous schedule on ${basename(flow.file, ".md")}` : undefined;
  return keep({ cron: on.schedule, said: said(on.schedule), inputs: on.inputs, handsOff: on.handsOff, overseer: on.overseer, rows, command, problem });
}

function workflowViewOf(home: HomePaths, flow: Flow, places: Places, agents: Agents, runs: Array<{ run: RunPaths; record: RunRecord }>): WorkflowView {
  const row = workflowRowOf(flow, agents, runs);
  const shown: RunRow[] = runs.slice(0, RUNS_SHOWN).map(({ run, record }) => runRow(home, run, record));
  const source = redactKnownCredentials(flow.source);
  const workflow = flow.workflow;
  if (!workflow) return { ...row, members: [], inputs: [], place: "worktree", copy: [], brief: "", runs: shown, source };
  const team = teamOf(workflow, (flow.project ?? places.here).dir);
  const members: WorkflowMember[] = memberNames(team).map((member) => {
    const spec = team.members[member]!;
    const agent = agentName(team, member);
    // Setup comes from the folder teamOf found its agent in: the project's, or the serve folder's for a user workflow.
    const found = agentFor(agents, member === SETUP ? (flow.project ?? places.here) : flow.project, agent);
    return keep({
      member,
      agent,
      avatar: avatarOf(found, agent),
      agentFile: found !== undefined,
      description: found?.description,
      model: spec.model ?? found?.read?.agent.model,
      effort: spec.effort ?? found?.read?.agent.effort,
      fresh: spec.fresh,
      setup: member === SETUP,
      to: Object.keys(spec.to),
    });
  });
  const inputs: InputSpec[] = Object.entries(workflow.inputs).map(([name, spec]) => ({ name, ...spec }));
  return {
    ...row,
    members,
    inputs,
    place: workflow.place,
    copy: workflow.copy,
    brief: redactKnownCredentials(workflow.brief),
    team: graphOf({ team, workflow: { name: workflow.name, file: workflow.file } }, []),
    runs: shown,
    source,
    ...(workflow.on ? { schedule: scheduleOf(home, flow, workflow.on) } : {}),
  };
}

// Skills.

/** A skill folder's SKILL.md of a place, read. */
interface Skill {
  name: string;
  program: Program;
  file: string;
  project?: Project;
  description?: string;
  body: string;
}

function skillFolders(project: Project | undefined): Array<{ dir: string; program: Program }> {
  if (project) {
    return [
      { dir: join(project.dir, ".claude", "skills"), program: "claude" },
      { dir: join(project.dir, ".agents", "skills"), program: "codex" },
    ];
  }
  return once([
    { dir: createHarness("claude").places().skills, program: "claude" },
    { dir: createHarness("codex").places().skills, program: "codex" },
  ]);
}

function skillsOf(places: Places): Skill[] {
  const skills: Skill[] = [];
  for (const project of [...places.projects, undefined]) {
    const seen = new Set<string>();
    for (const { dir, program } of skillFolders(project)) {
      for (const folder of filesOf(dir)) {
        const file = join(dir, folder, "SKILL.md");
        if (!existsSync(file)) continue;
        let source: string;
        try {
          source = readFileSync(file, "utf8");
        } catch {
          continue;
        }
        const { data, body } = splitFrontmatter(source);
        const name = text(data.name) ?? folder;
        if (seen.has(name)) continue;
        seen.add(name);
        skills.push(keep({ name, program, file, project, description: text(data.description), body }));
      }
    }
  }
  return skills;
}

/** The agents whose skills line names the skill. */
const chipsOf = (skill: Skill, agents: Agents): AgentChip[] =>
  [...agents.values()].flatMap((found) => [...found.values()]).filter((agent) => agent.skills?.includes(skill.name)).map((agent) => keep({ name: agent.name, avatar: avatarOf(agent, agent.name), project: agent.project }));

const skillRowOf = (skill: Skill, agents: Agents): SkillRow => keep({ name: skill.name, description: skill.description, file: skill.file, project: skill.project, program: skill.program, usedBy: chipsOf(skill, agents) });

// The calls.

/** GET /api/workflows: each workflow of each known project and of the home, by name. */
export function workflowRows(home: HomePaths, cwd: string): WorkflowRow[] {
  const places = placesOf(home, cwd);
  const agents = agentsOf(places);
  const runs = runsByFile(home);
  return sorted(
    places,
    flowsOf(home, places).map((flow) => workflowRowOf(flow, agents, runs.get(resolve(flow.file)) ?? [])),
  );
}

/**
 * GET /api/workflows/<name>?project=<dir>: one workflow with its members, team, last runs and
 * source. When no workflow has that name, the file of that base name, by the same project rules,
 * since a schedule and its run name a workflow by its file's base name. A name match wins.
 */
export function workflowView(home: HomePaths, cwd: string, name: string, project?: string): WorkflowView | undefined {
  const places = placesOf(home, cwd);
  const flows = flowsOf(home, places);
  const flow = pickRow(places, flows, name, project) ?? pickRow(places, flows, name, project, (row) => basename(row.file, ".md"));
  if (!flow) return undefined;
  return workflowViewOf(home, flow, places, agentsOf(places), runsByFile(home).get(resolve(flow.file)) ?? []);
}

function allAgents(home: HomePaths, places: Places): { agents: Agents; rows: Array<{ agent: Agent; row: AgentRow }> } {
  const agents = agentsOf(places);
  const flows = flowsOf(home, places);
  const rows = [...agents.values()].flatMap((found) => [...found.values()]).map((agent) => ({ agent, row: agentRowOf(agent, usedByOf(agent, flows, agents)) }));
  return { agents, rows };
}

/** GET /api/agents: each agent file of each known project and of the user's folders, by name. */
export function agentRows(home: HomePaths, cwd: string): AgentRow[] {
  const places = placesOf(home, cwd);
  return sorted(
    places,
    allAgents(home, places).rows.map(({ row }) => row),
  );
}

/** GET /api/agents/<name>?project=<dir>: one agent with its file's lines and its problems. */
export function agentView(home: HomePaths, cwd: string, name: string, project?: string): AgentView | undefined {
  const places = placesOf(home, cwd);
  const { rows } = allAgents(home, places);
  const picked = pickRow(
    places,
    rows.map(({ agent, row }) => ({ ...row, agent })),
    name,
    project,
  );
  if (!picked) return undefined;
  const { agent, ...row } = picked;
  const resolved = agent.read?.agent;
  const instructions = resolved?.instructions;
  return keep({
    ...row,
    tools: resolved?.tools,
    skills: agent.skills,
    mcpServers: agent.mcpServers,
    avatarLine: agent.avatarLine,
    instructions: instructions === undefined ? undefined : redactKnownCredentials(instructions),
    problems: agent.problem !== undefined ? [agent.problem] : agent.read!.problems,
  });
}

/** GET /api/skills: each skill of each known project and of each program's own folder, by name. */
export function skillRows(home: HomePaths, cwd: string): SkillRow[] {
  const places = placesOf(home, cwd);
  const agents = agentsOf(places);
  return sorted(
    places,
    skillsOf(places).map((skill) => skillRowOf(skill, agents)),
  );
}

/** GET /api/skills/<name>?project=<dir>: one skill with its body. */
export function skillView(home: HomePaths, cwd: string, name: string, project?: string): SkillView | undefined {
  const places = placesOf(home, cwd);
  const skill = pickRow(places, skillsOf(places), name, project);
  if (!skill) return undefined;
  return { ...skillRowOf(skill, agentsOf(places)), body: redactKnownCredentials(skill.body) };
}

// sous catalog.

/** A harness as sous catalog shows it. It is ready when its program is found, its version is one the adapter supports, and it lists its models. */
interface HarnessLine {
  name: Program;
  state: "ready" | "missing" | "unsupported" | "failing";
  version?: string;
  /** Why it is not ready, as the adapter or the program says it. */
  problem?: string;
  models: string[];
  efforts: string[];
}

async function harnessLine(name: Program, harness: Harness): Promise<HarnessLine> {
  const efforts = EFFORTS[name];
  const found = harness.find();
  if ("problem" in found) return { name, state: "missing", problem: found.problem, models: [], efforts };
  const { version, problem } = await harness.version(found.path);
  if (problem !== undefined) return keep({ name, state: "unsupported", version, problem, models: [], efforts });
  try {
    const models = await harness.models();
    if (models.length) return keep({ name, state: "ready", version, models, efforts });
    return keep({ name, state: "failing", version, problem: `${PROGRAM_NAMES[name]} listed no models.`, models: [], efforts });
  } catch (error) {
    return keep({ name, state: "failing", version, problem: error instanceof Error ? error.message : String(error), models: [], efforts });
  }
}

/** A workflow `sous run <name>` would load. problems is there when its file does not load or cannot be read. */
interface WorkflowLine {
  name: string;
  scope: "project" | "home";
  file: string;
  description?: string;
  inputs: Array<{ name: string; required: boolean; default?: string }>;
  members: string[];
  problems?: string[];
}

/** The workflow `sous run <name>` would load. A file that cannot be read is a row with that problem. */
function workflowLine(home: HomePaths, projectDir: string, name: string): WorkflowLine {
  const file = findWorkflow(name, projectDir, home.workflows)!;
  const scope = file === join(home.workflows, `${name}.md`) ? "home" : "project";
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    return { name, scope, file, inputs: [], members: [], problems: [`${file} cannot be read: ${(error as Error).message.replace(/\.$/, "")}.`] };
  }
  const { workflow, problems } = parseWorkflow(source, file);
  if (!workflow) return { name, scope, file, inputs: [], members: [], problems };
  const inputs = Object.entries(workflow.inputs).map(([input, spec]) => keep({ name: input, required: spec.required, default: spec.default }));
  return keep({ name, scope, file, description: workflow.description, inputs, members: memberNames(workflow.team) });
}

/** An agent `sous run` would use for a member of that name. problem is there when its file does not parse. */
interface AgentLine {
  name: string;
  harness: Program;
  model?: string;
  scope: "project" | "home";
  file: string;
  description?: string;
  problem?: string;
}

const agentLine = (agent: Agent): AgentLine =>
  keep({ name: agent.name, harness: agent.program, model: agent.read?.agent.model, scope: agent.project ? "project" : "home", file: agent.file, description: agent.description, problem: agent.problem });

/** Rows of cells as lines, after an indent of two. Each cell but a row's last is padded to its column's widest such cell and two spaces, and an empty column takes no room. */
function columns(rows: string[][]): string[] {
  const width = (at: number) => Math.max(0, ...rows.filter((row) => at < row.length - 1).map((row) => row[at]!.length));
  return rows.map((row) => `  ${row.map((cell, at) => (at === row.length - 1 || !width(at) ? cell : cell.padEnd(width(at) + 2))).join("")}`.trimEnd());
}

/** A title, then its lines, or "none". */
const section = (title: string, lines: string[]) => [title, ...(lines.length ? lines : ["  none"])];

/** The line, and `text` under it from column `at`, when there is text. */
const under = (line: string, at: number, text: string | undefined) => (text ? [line, `${" ".repeat(at)}${text}`] : [line]);

/** Text on one line. A program's or a parser's problem can hold newlines, and the text keeps one line per row. */
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();

/** A workflow's problems, marked, else its description, on one line. */
const flowNote = (one: WorkflowLine) => (one.problems ? `${one.problems.length === 1 ? "problem" : "problems"}: ${oneLine(one.problems.join(" "))}` : one.description && oneLine(one.description));

/** An agent's description, else its file's problem, marked, on one line. */
const agentNote = (one: AgentLine) => (one.problem !== undefined ? `problem: ${oneLine(one.problem)}` : oneLine(one.description ?? ""));

function catalogText(harnesses: HarnessLine[], workflows: WorkflowLine[], agents: AgentLine[]): string {
  // A harness that is not ready shows its problem in place of its version and models.
  const harnessRows = columns(harnesses.map((one) => (one.state === "ready" ? [one.name, one.state, `${PROGRAM_NAMES[one.name]} ${one.version}`, `models: ${one.models.join(", ")}`] : [one.name, one.state, oneLine(one.problem ?? "")])));
  const inputs = (one: WorkflowLine) => (one.inputs.length ? `inputs: ${one.inputs.map((input) => input.name + (input.required ? " (required)" : "")).join(", ")}` : "");
  const flowRows = columns(workflows.map((one) => [one.name, one.scope, inputs(one), one.members.length ? `members: ${one.members.join(", ")}` : ""]));
  // A workflow's description, or the problems of a file that does not load, sit under its scope.
  const scopeAt = 2 + Math.max(0, ...workflows.map((one) => one.name.length)) + 2;
  const agentRows = columns(agents.map((one) => [one.name, one.harness, one.model ?? "", one.scope, agentNote(one)]));
  return [
    ...section("harnesses", harnessRows.flatMap((line, at) => under(line, line.indexOf("models: "), harnesses[at]!.state === "ready" ? `efforts: ${harnesses[at]!.efforts.join(", ")}` : undefined))),
    ...section("workflows", flowRows.flatMap((line, at) => under(line, scopeAt, flowNote(workflows[at]!)))),
    ...section("agents", agentRows),
  ].join("\n");
}

/**
 * sous catalog: the harnesses on this machine, each with its state, version, models and efforts,
 * and the workflows and agents `sous run` would use in the project, each name once with the file
 * that wins, by name. The project is the run's in a member's shell, else the current folder.
 */
export async function catalog(home: HomePaths, cwd: string, harnessOf: (program: Program) => Harness, json: boolean, out: (text: string) => void): Promise<number> {
  const mark = memberMark();
  const projectDir = (mark?.run ? readRecord(runPaths(home, mark.run))?.projectDir : undefined) ?? cwd;
  const here = projectOf(projectDir);
  const found = agentsOf({ here, projects: [here] });
  const names = [...new Set([...(found.get(placeKey(here))?.keys() ?? []), ...(found.get("")?.keys() ?? [])])].sort();
  const agents = names.map((name) => agentLine(agentFor(found, here, name)!));
  const workflows = workflowNames(projectDir, home.workflows)
    .sort()
    .map((name) => workflowLine(home, projectDir, name));
  const harnesses = await Promise.all((["claude", "codex"] as const).map((name) => harnessLine(name, harnessOf(name))));
  out(json ? JSON.stringify({ harnesses, workflows, agents }, null, 2) : catalogText(harnesses, workflows, agents));
  return 0;
}

// MCP servers.
//
// No value that may hold a secret leaves whole, as the old engine's catalog/mcp.ts masked it. An
// env or header value that only names variables, such as "${LINEAR_API_KEY}" or "Bearer ${TOKEN}",
// shows as written, since the variable holds the secret. Any other shows as "••••", with its last
// four characters when it has 16 or more. The command, the args, the url and every other string of
// the entry go through redactText, a url's user, password and query values are hidden, and an arg
// that follows a flag such as --token is hidden too.

type Entry = Record<string, unknown>;

const MASK = "••••";
/** A literal shows its last four characters only when it has at least this many. */
const SHOW_END_FROM = 16;
/** The keys of an entry that hold an env or header value by name. */
const VALUES = new Set(["env", "environment", "headers", "http_headers"]);
/** A flag whose next arg is a secret. */
const SECRET_FLAG = /^--?[\w-]*(key|token|secret|password|passwd|auth|credential|cookie)[\w-]*$/i;
/** A ${NAME} reference, which names a variable and holds no secret itself. */
const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const REFERENCE_PART = /(\$\{[A-Za-z_][A-Za-z0-9_]*\})/;

const isEntry = (value: unknown): value is Entry => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Text that is only ${NAME} references. */
const onlyReferences = (value: string) => value.trim() !== "" && value.replace(REFERENCE, "").trim() === "";

/** Text with every credential redactText finds hidden. The references stay, so a long variable name never reads as a token. */
const hide = (value: string) =>
  value
    .split(REFERENCE_PART)
    .map((part, i) => (i % 2 ? part : redactText(part).value.replace(/\[REDACTED\]/g, MASK)))
    .join("");

/** A url with its user, its password and its query values hidden, unless a value only names variables. */
const hideUrl = (url: string) => hide(url.replace(/([?&][^=&#]+=)([^&#]*)/g, (_, key: string, value: string) => key + (value === "" || onlyReferences(value) ? value : MASK)));

/** Args with credentials hidden, and the arg after a flag such as --token, unless it only names variables. */
const hideArgs = (args: string[]) => args.map((arg, i) => (i > 0 && SECRET_FLAG.test(args[i - 1]!) && !onlyReferences(arg) ? MASK : hide(arg)));

/** One env or header value as the page may show it. */
const maskValue = (value: string) => (value.match(REFERENCE) ? hide(value) : value.length >= SHOW_END_FROM ? `${MASK}${value.slice(-4)}` : MASK);

/** The entry with its env and header values masked and every other string hidden. */
function maskEntry(value: unknown, key?: string): unknown {
  if (key !== undefined && VALUES.has(key) && isEntry(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, maskValue(String(item))]));
  if ((key === "args" || key === "command") && Array.isArray(value)) return hideArgs(value.map(String));
  if ((key === "url" || key === "httpUrl") && typeof value === "string") return hideUrl(value);
  if (typeof value === "string") return hide(value);
  if (Array.isArray(value)) return value.map((item) => maskEntry(item));
  if (isEntry(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, maskEntry(item, name)]));
  return value;
}

const urlOf = (entry: Entry) => (typeof entry.url === "string" ? entry.url : typeof entry.httpUrl === "string" ? entry.httpUrl : undefined);

/** The type key, else http for an entry with a url, such as a Codex one, else stdio. */
function kindOf(entry: Entry): McpConfig["kind"] {
  if (urlOf(entry) !== undefined && entry.type !== "stdio") return entry.type === "sse" ? "sse" : "http";
  return "stdio";
}

/** A masked entry as one config: the command and its args, or the url, and its env and headers. */
function configOf(entry: Entry, place: Omit<McpConfig, "kind" | "address" | "env" | "headers">): McpConfig {
  const kind = kindOf(entry);
  const masked = maskEntry(entry) as Entry;
  const strings = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  // The command may be the program and its args in one list.
  const command = Array.isArray(masked.command) ? strings(masked.command) : [...(typeof masked.command === "string" ? [masked.command] : []), ...strings(masked.args)];
  const address = kind === "stdio" ? command.join(" ") : (urlOf(masked) ?? "");
  const pairs = (...values: unknown[]) => Object.fromEntries(Object.entries(record(values.find(isEntry))).map(([name, item]) => [name, String(item)]));
  return keep({ ...place, kind, address, env: pairs(masked.env, masked.environment), headers: pairs(masked.headers, masked.http_headers) });
}

/** A config file's value, or undefined when it is not there or does not parse. */
function readConfig(file: string, parse: (source: string) => unknown): Entry | undefined {
  try {
    return record(parse(readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** The project's entry in the Claude config, by its folder as written or its real path. */
function localOf(config: Entry, dir: string): unknown {
  const projects = record(config.projects);
  let real = dir;
  try {
    real = realpathSync(dir);
  } catch {
    // A folder that is not there keeps its path.
  }
  return record(projects[dir] ?? projects[real]).mcpServers;
}

/**
 * The servers of every file that parses, by name, each name's configs in the order a program reads
 * them: Claude Code's local entry and .mcp.json of each project, then its own, then Codex's
 * .codex/config.toml of each project, then its own.
 */
function serversOf(places: Places): Map<string, McpConfig[]> {
  const servers = new Map<string, McpConfig[]>();
  const add = (found: unknown, place: Omit<McpConfig, "kind" | "address" | "env" | "headers">) => {
    for (const [name, entry] of Object.entries(record(found))) {
      if (isEntry(entry)) servers.set(name, [...(servers.get(name) ?? []), configOf(entry, place)]);
    }
  };
  const json = (source: string) => JSON.parse(source) as unknown;
  const claudeFile = createHarness("claude").places().mcp;
  const claude = readConfig(claudeFile, json);
  for (const project of places.projects) {
    if (claude) add(localOf(claude, project.dir), { program: "claude", scope: "local", project, file: claudeFile });
    const file = join(project.dir, ".mcp.json");
    add(readConfig(file, json)?.mcpServers, { program: "claude", scope: "project", project, file });
  }
  add(claude?.mcpServers, { program: "claude", scope: "user", file: claudeFile });
  for (const project of places.projects) {
    const file = join(project.dir, ".codex", "config.toml");
    add(readConfig(file, parseToml)?.mcp_servers, { program: "codex", scope: "project", project, file });
  }
  const codexFile = createHarness("codex").places().mcp;
  add(readConfig(codexFile, parseToml)?.mcp_servers, { program: "codex", scope: "user", file: codexFile });
  return servers;
}

/** GET /api/mcp: each MCP server of each known project and of the user, by name, with every config of its name. */
export function mcpRows(home: HomePaths, cwd: string): McpRow[] {
  const places = placesOf(home, cwd);
  return [...serversOf(places).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, configs]) => ({ name, configs }));
}

/** GET /api/mcp/<name>: one MCP server's configs and the agents whose mcpServers names it. Undefined when no file has the name. */
export function mcpView(home: HomePaths, cwd: string, name: string): McpView | undefined {
  const places = placesOf(home, cwd);
  const configs = serversOf(places).get(name);
  if (!configs) return undefined;
  const usedBy = [...agentsOf(places).values()]
    .flatMap((found) => [...found.values()])
    .filter((agent) => agent.mcpServers.includes(name))
    .map((agent) => keep({ name: agent.name, avatar: avatarOf(agent, agent.name), project: agent.project }));
  return { name, configs, usedBy };
}
