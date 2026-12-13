// The catalog (design 9.3): what a run in a project can use. The programs with their models and
// efforts, the YAML workflows of the project and the home, the agents of the folders of design
// 4.2, the skills each program finds, and the MCP servers each program's config names. Carried
// from sous 0.2.0's packages/cli/src/catalog.ts. A workflow's row counts what `sous check` finds, and its view
// has those problems and warnings, its file's text and its steps as the graph of a run that has
// not started. An agent's view names the workflows with a step that names it. Without a project,
// only the home's and the user's files count.
//
// An MCP server's command, args and url go through redactText, a url's user, password and query
// values are hidden, and an arg that follows a flag such as --token is hidden too. A skill's body
// and an agent's instructions go through redactKnownCredentials.

import type { AgentRow, AgentView, Catalog, InputView, McpRow, McpView, SkillRow, SkillView, WorkflowRow, WorkflowView } from "@sous-run/sdk";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { agentFolders, readAgentFile, splitFrontmatter, type AgentFormat } from "./agents.js";
import { programState } from "./doctor.js";
import { Missing } from "./errors.js";
import type { HomePaths } from "./home.js";
import { findWorkflow, OLD, readSource, workflowNames } from "./project.js";
import { harnessOf, offersOf } from "./programs.js";
import { redactKnownCredentials, redactText } from "./redact.js";
import { resolvePlan } from "./resolve.js";
import type { Program } from "./settings.js";
import { idleSteps } from "./views.js";
import { readWorkflow, type StepSource, type WorkflowSource } from "./workflow.js";

/** The fields that have a value. */
const keep = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** The names in a folder, sorted, or none when it is not there. */
function namesIn(dir: string): string[] {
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

// Workflows.

/** The inputs of a workflow, in the order its file writes them. */
const inputsOf = (workflow: WorkflowSource | undefined): InputView[] =>
  Object.entries(workflow?.inputs ?? {}).map(([name, spec]) => keep({ name, type: spec.type ?? "string", required: spec.required, default: spec.default, description: spec.description }));

/** A workflow file's text, or none when it does not read. */
function sourceOf(file: string): string | undefined {
  const read = readSource(file);
  return "source" in read ? read.source : undefined;
}

/** The workflow a file holds, or none when it does not read or does not parse. */
function workflowOf(file: string): WorkflowSource | undefined {
  const source = sourceOf(file);
  return source === undefined ? undefined : readWorkflow(source, file).workflow;
}

/** A workflow's row without its counts, by its file. A file that does not read has no inputs. */
function workflowHead(name: string, file: string): Omit<WorkflowRow, "problems" | "warnings"> {
  const workflow = workflowOf(file);
  return keep({ name, file, description: workflow?.description, inputs: inputsOf(workflow) });
}

/**
 * What `sous check` finds in a workflow, and its plan when it has no problem. An old Markdown
 * workflow has the one problem that says so. Without a project, it resolves as if the home were
 * the project.
 */
async function checked(home: HomePaths, file: string, project: string | undefined) {
  if (extname(file) === ".md") return { problems: [OLD], warnings: [], plan: undefined };
  return resolvePlan({ workflow: file, project: project ?? home.home, home, offers: offersOf(home) });
}

/** The workflows of the project and the home, by name, each with how many problems and warnings it has. */
const workflowRows = (home: HomePaths, project: string | undefined): Promise<WorkflowRow[]> =>
  Promise.all(
    workflowNames(project, home).map(async (name) => {
      const file = findWorkflow(name, project, home)!;
      const { problems, warnings } = await checked(home, file, project);
      return { ...workflowHead(name, file), problems: problems.length, warnings: warnings.length };
    }),
  );

/**
 * GET /workflows/<name>: the workflow with what `sous check` finds, its file's text with known
 * credentials hidden, and its steps as the graph of a run that has not started, empty when it has
 * problems.
 */
export async function workflowView(home: HomePaths, name: string, project: string | undefined): Promise<WorkflowView> {
  const file = findWorkflow(name, project, home);
  if (file === undefined) throw new Missing(`There is no workflow ${name}.`);
  const { problems, warnings, plan } = await checked(home, file, project);
  const head = extname(file) === ".md" ? { name, file, inputs: [] } : workflowHead(name, file);
  return { ...head, problems, warnings, source: redactKnownCredentials(sourceOf(file) ?? ""), steps: plan ? idleSteps(plan) : [] };
}

// Agents.

/** The agent files of the folders of design 4.2, by name, the first of a name in that order. */
function agentFiles(home: HomePaths, project: string | undefined): Array<{ name: string; file: string; format: AgentFormat }> {
  const seen = new Set<string>();
  const found: Array<{ name: string; file: string; format: AgentFormat }> = [];
  for (const { dir, format, ending } of agentFolders(project, home)) {
    for (const entry of namesIn(dir)) {
      const file = join(dir, entry);
      if (!entry.endsWith(ending) || !isFile(file)) continue;
      const name = entry.slice(0, -ending.length);
      if (seen.has(name)) continue;
      seen.add(name);
      found.push({ name, file, format });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** An agent's row, from its file. */
function agentRow(name: string, file: string, format: AgentFormat): { row: AgentRow; agent: ReturnType<typeof readAgentFile> } {
  const agent = readAgentFile(file, format);
  return { row: keep({ name, file, harness: agent.harness ?? "claude", description: agent.description, avatar: agent.avatar, model: agent.defaults.model }), agent };
}

/**
 * Whether a step, or a branch of it, names the agent: by its own `agent`, or, as an agent step
 * that names none, by its workflow's defaults. The project's and the user's default agent do not
 * count, since the workflow does not name them.
 */
function names(step: StepSource, agent: string, defaults: string | undefined): boolean {
  if ((step.settings.agent ?? (step.kind === "agent" ? defaults : undefined)) === agent) return true;
  return step.branches.some((branch) => names(branch, agent, defaults));
}

/** The workflows of the project and the home with a step that names the agent, by name, each with its description. */
function usedBy(home: HomePaths, agent: string, project: string | undefined): AgentView["usedBy"] {
  return workflowNames(project, home).flatMap((name) => {
    const workflow = workflowOf(findWorkflow(name, project, home)!);
    if (!workflow?.steps.some((step) => names(step, agent, workflow.defaults.agent))) return [];
    return [keep({ name, description: workflow.description })];
  });
}

/**
 * GET /agents/<name>: the agent with its file's settings, its instructions, its problems and the
 * workflows that name it. Its avatar says which keys sous picked from the name, with the avatar
 * line as the file writes it (decision 101).
 */
export function agentView(home: HomePaths, name: string, project: string | undefined): AgentView {
  const found = agentFiles(home, project).find((one) => one.name === name);
  if (!found) throw new Missing(`There is no agent ${name}.`);
  const { row, agent } = agentRow(found.name, found.file, found.format);
  const { effort, skills, mcp_servers: servers, tools } = agent.defaults;
  return keep({
    ...row,
    avatar: { ...agent.avatar, picked: agent.picked, ...(agent.avatarLine === undefined ? {} : { line: agent.avatarLine }) },
    effort,
    skills: skills ?? [],
    mcpServers: Object.entries(servers ?? {})
      .filter(([, server]) => server !== false)
      .map(([server]) => server),
    tools: { allow: tools?.allow ?? [], deny: tools?.deny ?? [] },
    instructions: redactKnownCredentials(agent.instructions ?? ""),
    problems: agent.problems,
    usedBy: usedBy(home, name, project),
  });
}

// Skills.

/** A skill with its body. */
type Skill = SkillRow & { body: string };

/** The skills folders: the project's for Claude Code and for Codex, then each program's own. */
function skillFolders(home: HomePaths, project: string | undefined): Array<{ dir: string; harness: Program }> {
  return once([
    ...(project === undefined
      ? []
      : [
          { dir: join(project, ".claude", "skills"), harness: "claude" as const },
          { dir: join(project, ".agents", "skills"), harness: "codex" as const },
        ]),
    { dir: harnessOf(home, "claude").places().skills, harness: "claude" as const },
    { dir: harnessOf(home, "codex").places().skills, harness: "codex" as const },
  ]);
}

/** Each skill of the folders, by the name its SKILL.md gives, else its folder's. The first of a name wins. */
function skillsOf(home: HomePaths, project: string | undefined): Skill[] {
  const seen = new Set<string>();
  const skills: Skill[] = [];
  for (const { dir, harness } of skillFolders(home, project)) {
    for (const folder of namesIn(dir)) {
      const file = join(dir, folder, "SKILL.md");
      if (!isFile(file)) continue;
      let source: string;
      try {
        source = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const { data, body } = splitFrontmatter(source, true);
      const name = text(record(data).name) ?? folder;
      if (seen.has(name)) continue;
      seen.add(name);
      skills.push(keep({ name, file, harness, description: text(record(data).description), body }));
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/** GET /skills/<name>: the skill with its text. */
export function skillView(home: HomePaths, name: string, project: string | undefined): SkillView {
  const skill = skillsOf(home, project).find((one) => one.name === name);
  if (!skill) throw new Missing(`There is no skill ${name}.`);
  return { ...skill, body: redactKnownCredentials(skill.body) };
}

// MCP servers. An env or header value is never shown.

type Entry = Record<string, unknown>;

const MASK = "••••";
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

const urlOf = (entry: Entry) => (typeof entry.url === "string" ? entry.url : typeof entry.httpUrl === "string" ? entry.httpUrl : undefined);

/** One config of a server: the file that names it, the program that reads that file, its kind and its masked address. */
type McpConfig = McpView;

/** The config of one entry: a server with a url is http, an sse one too, and any other is stdio. */
function configOf(name: string, entry: Entry, file: string, harness: Program): McpConfig {
  const url = urlOf(entry);
  if (url !== undefined && entry.type !== "stdio") return { name, file, harness, kind: "http", address: hideUrl(url) };
  const strings = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  // The command may be the program and its args in one list.
  const command = Array.isArray(entry.command) ? strings(entry.command) : [...(typeof entry.command === "string" ? [entry.command] : []), ...strings(entry.args)];
  return { name, file, harness, kind: "stdio", address: hideArgs(command).join(" ") };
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
 * Every config of every file that parses, in the order a program reads them: Claude Code's local
 * entry of the project and its .mcp.json, then Claude Code's own, then the project's
 * .codex/config.toml, then Codex's own.
 */
function serversOf(home: HomePaths, project: string | undefined): McpConfig[] {
  const configs: McpConfig[] = [];
  const add = (found: unknown, file: string, harness: Program) => {
    for (const [name, entry] of Object.entries(record(found))) if (isEntry(entry)) configs.push(configOf(name, entry, file, harness));
  };
  const json = (source: string) => JSON.parse(source) as unknown;
  const claudeFile = harnessOf(home, "claude").places().mcp;
  const claude = readConfig(claudeFile, json);
  if (project !== undefined) {
    if (claude) add(localOf(claude, project), claudeFile, "claude");
    const file = join(project, ".mcp.json");
    add(readConfig(file, json)?.mcpServers, file, "claude");
  }
  add(claude?.mcpServers, claudeFile, "claude");
  if (project !== undefined) {
    const file = join(project, ".codex", "config.toml");
    add(readConfig(file, parseToml)?.mcp_servers, file, "codex");
  }
  const codexFile = harnessOf(home, "codex").places().mcp;
  add(readConfig(codexFile, parseToml)?.mcp_servers, codexFile, "codex");
  return configs;
}

/** GET /mcp/<name>: the first config of the server's name, in the order the programs read them. */
export function mcpView(home: HomePaths, name: string, project: string | undefined): McpView {
  const config = serversOf(home, project).find((one) => one.name === name);
  if (!config) throw new Missing(`There is no MCP server ${name}.`);
  return config;
}

// The catalog.

/**
 * GET /catalog: the programs, the workflows, the agents, the skills and the MCP servers, each by
 * name. A project folder that is not there is Missing (decision 103).
 */
export async function catalog(home: HomePaths, project: string | undefined): Promise<Catalog> {
  if (project !== undefined && !statSync(project, { throwIfNoEntry: false })?.isDirectory()) throw new Missing(`There is no folder at ${project}.`);
  const programs: Program[] = ["claude", "codex"];
  const harnesses = (await Promise.all(programs.map((program) => programState(home, program)))).map((state) => state.row);
  const mcp: McpRow[] = serversOf(home, project)
    .map(({ address: _address, ...row }) => row)
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    harnesses,
    workflows: await workflowRows(home, project),
    agents: agentFiles(home, project).map(({ name, file, format }) => agentRow(name, file, format).row),
    skills: skillsOf(home, project).map(({ body: _body, ...row }) => row),
    mcp,
  };
}
