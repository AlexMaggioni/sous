// Agent files (design 4.1 and 4.2). findAgent finds an agent's file by its name, in the order of
// 4.2: the project's .sous/agents, the home's agents, the Claude Code agents folders and the Codex
// agents folders. readAgentFile reads a file of each of the three formats into one shape: a sous
// file as strict YAML with the keys of 4.1, a Claude Code file with a loose frontmatter, and a Codex
// file as TOML. It never throws: what is wrong with a file comes back as its problems.
//
// A value such as ${LINEAR_API_KEY} in a server's env or headers stays as the file writes it. The
// run engine fills it in from the environment when a turn starts, so a secret never lands in the
// plan or in run.json.
//
// splitFrontmatter and the Claude Code and Codex readers are carried from sous 0.2.0's packages/cli/src/agents.ts.

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, sep } from "node:path";
import { createHarness } from "@sous-run/harnesses";
import type { Avatar } from "@sous-run/sdk";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import { readAvatar, type Picked } from "./avatar.js";
import { parseError, unreadable } from "./errors.js";
import { readDefaults, userHome, type Defaults, type HomePaths, type McpServerSetting } from "./home.js";
import type { Program } from "./settings.js";

/** The three formats of an agent file. */
export type AgentFormat = "sous" | "claude" | "codex";

/** An agent file, read. */
export interface AgentFile {
  /** The agent's name: the file's name without its ending. */
  name: string;
  file: string;
  format: AgentFormat;
  /** The program the file names. A Claude Code file names claude and a Codex file codex. A sous file names one when it has a harness line. */
  harness?: Program;
  description?: string;
  /** The body, or a Codex file's developer_instructions: the role instructions. */
  instructions?: string;
  /** The file's layer of settings: model, effort, skills, mcp_servers, tools and, in a sous file, secrets. */
  defaults: Defaults;
  avatar: Avatar;
  /** Which keys of the avatar sous picked from the name, since the avatar line left them out or got them wrong. */
  picked: Picked;
  /** The avatar line as the file writes it, when it has one, for the agent page (decision 101). */
  avatarLine?: string;
  /** Each problem of the file as one sentence that names the file. */
  problems: string[];
}

/** The keys of a sous agent file's frontmatter, in the order of design 4.1. */
const AGENT_KEYS = ["description", "harness", "model", "effort", "skills", "mcp_servers", "tools", "secrets", "avatar"];
/** The keys of AGENT_KEYS that are settings, read as a layer of defaults. */
const SETTING_KEYS = ["harness", "model", "effort", "skills", "mcp_servers", "tools", "secrets"];

/** A name sous looks for: no slash, and not . or .. */
const NAME = /^[A-Za-z0-9._-]+$/;

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile();

/** A folder of agent files, with their format and the ending of their names. */
export interface AgentFolder {
  dir: string;
  format: AgentFormat;
  ending: ".md" | ".toml";
}

/**
 * The folders of agent files in the order of design 4.2: the project's .sous/agents, the home's
 * agents, the Claude Code agents folders and the Codex agents folders. The Claude Code folder that
 * its own variable moves is read at each call. Without a project, only the home's and the user's.
 */
export function agentFolders(project: string | undefined, home: HomePaths): AgentFolder[] {
  const user = userHome();
  const moved = createHarness("claude").login().value;
  const folders: Array<AgentFolder | false> = [
    project !== undefined && { dir: join(project, ".sous", "agents"), format: "sous", ending: ".md" },
    { dir: home.agents, format: "sous", ending: ".md" },
    project !== undefined && { dir: join(project, ".claude", "agents"), format: "claude", ending: ".md" },
    moved ? { dir: join(moved, "agents"), format: "claude", ending: ".md" } : false,
    { dir: join(user, ".claude", "agents"), format: "claude", ending: ".md" },
    project !== undefined && { dir: join(project, ".codex", "agents"), format: "codex", ending: ".toml" },
    { dir: join(user, ".codex", "agents"), format: "codex", ending: ".toml" },
  ];
  return folders.filter((folder): folder is AgentFolder => folder !== false);
}

/** The file of the agent `name`, and its format, in the order of design 4.2, or undefined when no place has one. */
export function findAgent(name: string, project: string, home: HomePaths): { file: string; format: AgentFormat } | undefined {
  if (!NAME.test(name) || name === "." || name === "..") return undefined;
  for (const { dir, format, ending } of agentFolders(project, home)) {
    const file = join(dir, `${name}${ending}`);
    if (isFile(file)) return { file, format };
  }
  return undefined;
}

/** The format of a file by where it is: .toml is Codex, a file in a .claude folder or in the folder Claude Code's variable names is Claude Code, and any other is sous. */
function formatOf(file: string): AgentFormat {
  if (extname(file) === ".toml") return "codex";
  const moved = createHarness("claude").login().value;
  if (file.split(/[\\/]/).includes(".claude") || (moved && file.startsWith(join(moved, "agents") + sep))) return "claude";
  return "sous";
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

const strings = (value: unknown): string[] | undefined => {
  if (typeof value === "string") {
    const items = value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return items.length ? items : undefined;
  }
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return undefined;
};

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Top-level `key: value` lines, for a frontmatter strict YAML rejects, such as a description with a colon in it, which Claude Code accepts. */
function looseFrontmatter(yaml: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of yaml.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (!match || !match[2]) continue;
    const value = match[2].trim();
    out[match[1]!] =
      value.startsWith("[") && value.endsWith("]")
        ? value
            .slice(1, -1)
            .split(",")
            .map((item) => item.trim().replace(/^["']|["']$/g, ""))
            .filter(Boolean)
        : value.replace(/^["']|["']$/g, "");
  }
  return out;
}

/**
 * A Markdown file's frontmatter, which may be empty, and its body. With `loose`, a frontmatter
 * strict YAML rejects gives its top-level `key: value` lines. Without it, it throws.
 */
export function splitFrontmatter(content: string, loose: boolean): { data: unknown; body: string } {
  const match = /^﻿?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(content);
  if (!match) return { data: {}, body: content.trim() };
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "") ?? {};
  } catch (error) {
    if (!loose) throw error;
    data = looseFrontmatter(match[1] ?? "");
  }
  return { data, body: (match[2] ?? "").trim() };
}

/** The servers an agent's mcpServers names: each entry is a server's name or an inline server keyed by its name. */
const entriesOf = (value: unknown): unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** The names of the servers mcpServers names, by name or inline. */
const serverNames = (value: unknown): string[] => entriesOf(value).flatMap((entry) => (typeof entry === "string" ? (strings(entry) ?? []) : Object.keys(record(entry))));

/** The inline servers of a Claude Code file's mcpServers, as a layer's mcp_servers, and a problem for each it cannot run. */
function inlineServers(value: unknown, file: string, problems: string[]): Record<string, McpServerSetting> | undefined {
  const servers: Record<string, McpServerSetting> = {};
  for (const entry of entriesOf(value)) {
    for (const [name, spec] of Object.entries(record(entry))) {
      const server = record(spec);
      const type = server.type ?? (server.url !== undefined ? "http" : "stdio");
      if (type === "stdio" && text(server.command)) {
        const args = strings(server.args);
        servers[name] = { command: text(server.command)!, ...(args ? { args } : {}), ...(server.env !== undefined ? { env: record(server.env) as Record<string, string> } : {}) };
      } else if (type === "http" && text(server.url)) {
        servers[name] = { url: text(server.url)!, ...(server.headers !== undefined ? { headers: record(server.headers) as Record<string, string> } : {}) };
      } else if (type === "stdio" || type === "http") problems.push(`${file}: the MCP server ${name} has no ${type === "stdio" ? "command" : "url"}.`);
      else problems.push(`${file}: the MCP server ${name} has the type ${String(type)}. sous runs stdio and http servers.`);
    }
  }
  return Object.keys(servers).length ? servers : undefined;
}

/** `lines` with each line's trailing spaces cut, up to the last line that is not blank or a comment. */
function asWritten(lines: string[]): string[] {
  const cut = lines.map((one) => one.trimEnd());
  while (cut.length > 1 && /^\s*(#.*)?$/.test(cut.at(-1) as string)) cut.pop();
  return cut;
}

/**
 * The lines of `source` that set the avatar, as the file writes them, joined with newlines
 * (decision 101). In a frontmatter, the line that starts with `avatar:` and, for a block, each
 * indented line under it. In a Codex file, the lines that start with `avatar =` or `avatar.`
 * before the first table, and an `[avatar]` table with its lines. Carried from linesOf in
 * sous 0.2.0's packages/cli/src/catalog.ts, which kept the first line only.
 */
function avatarLineOf(source: string, format: AgentFormat): string | undefined {
  if (format === "codex") {
    const lines = source.split(/\r?\n/);
    const isTable = (one: string) => /^\s*\[/.test(one);
    const tables = lines.findIndex(isTable);
    const top = (tables < 0 ? lines : lines.slice(0, tables)).filter((one) => /^avatar\s*[=.]/.test(one));
    const start = lines.findIndex((one) => /^\s*\[\s*avatar\s*\]\s*(#.*)?$/.test(one));
    const end = start < 0 ? -1 : lines.findIndex((one, index) => index > start && isTable(one));
    const table = start < 0 ? [] : lines.slice(start, end < 0 ? undefined : end);
    const found = [...top.map((one) => one.trimEnd()), ...(table.length ? asWritten(table) : [])];
    return found.length ? found.join("\n") : undefined;
  }
  const front = (/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? "").split(/\r?\n/);
  const start = front.findIndex((one) => /^avatar\s*:/.test(one));
  if (start < 0) return undefined;
  const after = front.slice(start + 1);
  const under = after.findIndex((one) => !/^([ \t]|$)/.test(one));
  return asWritten([front[start] as string, ...(under < 0 ? after : after.slice(0, under))]).join("\n");
}

/**
 * Sets the agent's avatar from the file's avatar line, `value`, for the agent the file's name
 * names: the avatar, the keys sous picked, the line as `source` writes it, and the line's problems,
 * each with the file in front.
 */
function setAvatar(agent: AgentFile, value: unknown, source: string): void {
  const read = readAvatar(value, agent.name);
  agent.avatar = read.avatar;
  agent.picked = read.picked;
  const line = avatarLineOf(source, agent.format);
  if (line !== undefined) agent.avatarLine = line;
  agent.problems.push(...read.problems.map((problem) => `${agent.file}: ${problem}`));
}

/** A Claude Code agent file, with a loose frontmatter. */
function readClaudeAgent(file: string, source: string, agent: AgentFile): void {
  const { data: parsed, body } = splitFrontmatter(source, true);
  const data = record(parsed);
  agent.harness = "claude";
  const description = text(data.description);
  if (description !== undefined) agent.description = description;
  if (body) agent.instructions = body;
  const model = text(data.model);
  if (model !== undefined && model !== "inherit") agent.defaults.model = model;
  const effort = text(data.effort);
  if (effort !== undefined) agent.defaults.effort = effort;
  const skills = strings(data.skills);
  if (skills?.length) agent.defaults.skills = skills;
  const servers = inlineServers(data.mcpServers, file, agent.problems);
  if (servers !== undefined) agent.defaults.mcp_servers = servers;
  // Claude Code gives a subagent the tools of the servers its mcpServers names, so a tools list
  // that names only built-in tools still lets those servers' tools run. mcp__<server> allows them.
  const listed = strings(data.tools);
  const allow = listed?.length ? [...new Set([...listed, ...serverNames(data.mcpServers).map((name) => `mcp__${name}`)])] : undefined;
  const deny = strings(data.disallowedTools);
  if (allow?.length || deny?.length) agent.defaults.tools = { ...(allow?.length ? { allow } : {}), ...(deny?.length ? { deny } : {}) };
  setAvatar(agent, data.avatar, source);
}

/** A Codex agent file, as TOML. */
function readCodexAgent(file: string, source: string, agent: AgentFile): void {
  agent.harness = "codex";
  let data: Record<string, unknown>;
  try {
    data = record(parseToml(source));
  } catch (error) {
    agent.problems.push(`${file} is not valid TOML: ${parseError(error)}`);
    return;
  }
  const description = text(data.description);
  if (description !== undefined) agent.description = description;
  const instructions = text(data.developer_instructions);
  if (instructions !== undefined) agent.instructions = instructions;
  const model = text(data.model);
  if (model !== undefined) agent.defaults.model = model;
  const effort = text(data.model_reasoning_effort);
  if (effort !== undefined) agent.defaults.effort = effort;
  setAvatar(agent, data.avatar, source);
}

/** A sous agent file: strict YAML with the keys of design 4.1. */
function readSousAgent(file: string, source: string, agent: AgentFile): void {
  let parsed: { data: unknown; body: string };
  try {
    parsed = splitFrontmatter(source, false);
  } catch (error) {
    agent.problems.push(`${file} does not parse: ${parseError(error)}`);
    return;
  }
  if (parsed.body) agent.instructions = parsed.body;
  if (typeof parsed.data !== "object" || parsed.data === null || Array.isArray(parsed.data)) {
    agent.problems.push(`${file} does not parse: its frontmatter is no map of keys.`);
    return;
  }
  const data = parsed.data as Record<string, unknown>;
  for (const key of Object.keys(data)) if (!AGENT_KEYS.includes(key)) agent.problems.push(`The agent file ${file} has an unknown key \`${key}\`. It takes ${AGENT_KEYS.join(", ")}.`);
  if (data.description !== undefined) {
    if (typeof data.description === "string") agent.description = data.description;
    else agent.problems.push(`description in ${file} must be a text.`);
  }
  const settings = Object.fromEntries(SETTING_KEYS.filter((key) => data[key] !== undefined).map((key) => [key, data[key]]));
  try {
    const { harness, ...defaults } = readDefaults(settings, "", file);
    if (harness !== undefined) agent.harness = harness;
    agent.defaults = defaults;
  } catch (error) {
    agent.problems.push((error as Error).message);
  }
  setAvatar(agent, data.avatar, source);
}

/**
 * The agent file `file`, read in its format: the one `format` names, else the one where the file
 * is gives. A file that cannot be read or parsed comes back with its problem, the avatar its name
 * picks and no settings.
 */
export function readAgentFile(file: string, format: AgentFormat = formatOf(file)): AgentFile {
  const name = basename(file, extname(file));
  const { avatar, picked } = readAvatar(undefined, name);
  const agent: AgentFile = { name, file, format, defaults: {}, avatar, picked, problems: [] };
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    agent.problems.push(unreadable(file, error));
    return agent;
  }
  if (format === "codex") readCodexAgent(file, source, agent);
  else if (format === "claude") readClaudeAgent(file, source, agent);
  else readSousAgent(file, source, agent);
  return agent;
}
