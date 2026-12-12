// The catalog (design 9.3): what a run in a project can use. The programs with their models and
// efforts, the YAML workflows of the project and the home, the agents of the folders of design
// 4.2, the skills each program finds, and the MCP servers each program's config names. Carried
// from packages/cli/src/catalog.ts. A workflow's view has its steps as the graph of a run that has
// not started. Without a project, only the home's and the user's files count.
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
import { readWorkflow, type WorkflowSource } from "./workflow.js";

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

/** A workflow's row, by its file. A file that does not read is a row with no inputs. */
function workflowRow(name: string, file: string): WorkflowRow {
  const read = readSource(file);
  const workflow = "source" in read ? readWorkflow(read.source, file).workflow : undefined;
  return keep({ name, file, description: workflow?.description, inputs: inputsOf(workflow) });
}

/** The workflows of the project and the home, by name. */
const workflowRows = (home: HomePaths, project: string | undefined): WorkflowRow[] =>
  workflowNames(project, home).map((name) => workflowRow(name, findWorkflow(name, project, home)!));

/**
 * GET /workflows/<name>: the workflow with what `sous check` finds, and its steps as the graph of
 * a run that has not started, empty when it has problems. Without a project, it resolves as if the
 * home were the project.
 */
export async function workflowView(home: HomePaths, name: string, project: string | undefined): Promise<WorkflowView> {
  const file = findWorkflow(name, project, home);
  if (file === undefined) throw new Missing(`There is no workflow ${name}.`);
  if (extname(file) === ".md") return { name, file, inputs: [], problems: [OLD], warnings: [], steps: [] };
  const resolved = await resolvePlan({ workflow: file, project: project ?? home.home, home, offers: offersOf(home) });
  return { ...workflowRow(name, file), problems: resolved.problems, warnings: resolved.warnings, steps: resolved.plan ? idleSteps(resolved.plan) : [] };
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
  return { row: keep({ name, file, harness: agent.harness ?? "claude", description: agent.description, avatar: agent.avatar }), agent };
}

/** GET /agents/<name>: the agent with its file's settings, its instructions and its problems. */
export function agentView(home: HomePaths, name: string, project: string | undefined): AgentView {
  const found = agentFiles(home, project).find((one) => one.name === name);
  if (!found) throw new Missing(`There is no agent ${name}.`);
  const { row, agent } = agentRow(found.name, found.file, found.format);
  const { model, effort, skills, mcp_servers: servers, tools } = agent.defaults;
  return keep({
    ...row,
    model,
    effort,
    skills: skills ?? [],
    mcpServers: Object.entries(servers ?? {})
      .filter(([, server]) => server !== false)
      .map(([server]) => server),
    tools: { allow: tools?.allow ?? [], deny: tools?.deny ?? [] },
    instructions: redactKnownCredentials(agent.instructions ?? ""),
    problems: agent.problems,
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

/** GET /catalog: the programs, the workflows, the agents, the skills and the MCP servers, each by name. */
export async function catalog(home: HomePaths, project: string | undefined): Promise<Catalog> {
  const programs: Program[] = ["claude", "codex"];
  const harnesses = (await Promise.all(programs.map((program) => programState(home, program)))).map((state) => state.row);
  const mcp: McpRow[] = serversOf(home, project)
    .map(({ address: _address, ...row }) => row)
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    harnesses,
    workflows: workflowRows(home, project),
    agents: agentFiles(home, project).map(({ name, file, format }) => agentRow(name, file, format).row),
    skills: skillsOf(home, project).map(({ body: _body, ...row }) => row),
    mcp,
  };
}
