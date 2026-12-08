// A member's agent file. sous looks for <name>.md in the project's .claude/agents, then in the
// agents folder of the config folder Claude Code's variable names, when it is set, as Claude Code
// does, then in ~/.claude/agents. The Claude adapter reads that variable. Then it
// looks for <name>.toml in the project's .codex/agents and ~/.codex/agents. The
// file's body becomes the session's instructions, and its frontmatter may set the model and the
// tools. A tools list also allows the tools of each MCP server that mcpServers names. Its avatar
// line, `avatar: { shape, color }` in a Markdown file's frontmatter or
// `avatar = { shape = "x", color = "y" }` in a TOML file, sets the agent's avatar, and avatar.ts
// readAvatar picks what the line leaves out or gets wrong. agentProblems names a bad line for sous
// check. A name with no file is a plain Claude Code session.
//
// splitFrontmatter and the readers are trimmed from the old engine's agents.ts, which the switch
// deleted.

import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { createHarness } from "@sous-run/harnesses";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import { readAvatar } from "./avatar.js";
import { userHome } from "./home.js";
import { agentFileText } from "./settings.js";
import type { ResolvedAgent } from "./store.js";
import type { Team } from "./workflow.js";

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

/** A Markdown file's frontmatter, which may be empty, and its body. A frontmatter strict YAML rejects gives its top-level `key: value` lines. */
export function splitFrontmatter(content: string): { data: Record<string, unknown>; body: string } {
  const match = /^﻿?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(content);
  if (!match) return { data: {}, body: content.trim() };
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    data = looseFrontmatter(match[1] ?? "");
  }
  return { data: record(data), body: (match[2] ?? "").trim() };
}

function compact(agent: ResolvedAgent): ResolvedAgent {
  return Object.fromEntries(Object.entries(agent).filter(([, value]) => value !== undefined)) as ResolvedAgent;
}

/** The servers an agent's mcpServers names: each entry is a server's name or an inline server keyed by its name. */
export const serverNames = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((entry) => (typeof entry === "string" ? (strings(entry) ?? []) : Object.keys(record(entry))));

/** An agent file read, and the problems of its lines, each with the file in front. */
export interface Read {
  agent: ResolvedAgent;
  problems: string[];
}

/** The avatar of a file's avatar line, for the agent the file's name names, and its problem, if any. */
function avatarOf(value: unknown, file: string): { avatar: ResolvedAgent["avatar"]; problems: string[] } {
  const { avatar, problem } = readAvatar(value, basename(file, extname(file)));
  return { avatar, problems: problem === undefined ? [] : [`${file}: ${problem}`] };
}

function readClaudeAgent(file: string): Read {
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"));
  const { avatar, problems } = avatarOf(data.avatar, file);
  const model = text(data.model);
  // Claude Code gives a subagent the tools of the servers its mcpServers names, so a tools list
  // that names only built-in tools still lets those servers' tools run. mcp__<server> allows them.
  const listed = strings(data.tools);
  const allow = listed?.length ? [...new Set([...listed, ...serverNames(data.mcpServers).map((name) => `mcp__${name}`)])] : listed;
  const deny = strings(data.disallowedTools);
  const agent = compact({
    program: "claude",
    file,
    instructions: body || undefined,
    model: model === "inherit" ? undefined : model,
    effort: text(data.effort),
    tools: allow || deny ? { ...(allow ? { allow } : {}), ...(deny ? { deny } : {}) } : undefined,
    avatar,
  });
  return { agent, problems };
}

function readCodexAgent(file: string): Read {
  let data: Record<string, unknown>;
  try {
    data = record(parseToml(readFileSync(file, "utf8")));
  } catch (error) {
    throw new Error(`${file} is not valid TOML: ${(error as Error).message}`);
  }
  const { avatar, problems } = avatarOf(data.avatar, file);
  const agent = compact({
    program: "codex",
    file,
    instructions: text(data.developer_instructions),
    model: text(data.model),
    effort: text(data.model_reasoning_effort),
    avatar,
  });
  return { agent, problems };
}

/** An agent file, read as TOML when its name ends in .toml and as Markdown otherwise. */
export const readAgentFile = (file: string): Read => (extname(file) === ".toml" ? readCodexAgent(file) : readClaudeAgent(file));

/** The problems of an agent file's lines, each with the file in front, such as a bad avatar line. A file that does not parse throws, naming it. */
export function agentProblems(file: string): string[] {
  return readAgentFile(file).problems;
}

/** True when the project itself has an agent of this name: .claude/agents/<name>.md or .codex/agents/<name>.toml. */
export function projectHasAgent(name: string, projectDir: string): boolean {
  return existsSync(join(projectDir, ".claude", "agents", `${name}.md`)) || existsSync(join(projectDir, ".codex", "agents", `${name}.toml`));
}

/** The agent file of a name, read, or a plain Claude Code session when there is none. A file that does not parse throws, naming it. */
export function resolveAgent(name: string, projectDir: string): ResolvedAgent {
  const home = userHome();
  const moved = createHarness("claude").login().value;
  const config = moved ? [join(moved, "agents")] : [];
  for (const dir of [join(projectDir, ".claude", "agents"), ...config, join(home, ".claude", "agents")]) {
    const file = join(dir, `${name}.md`);
    if (existsSync(file)) return readClaudeAgent(file).agent;
  }
  for (const dir of [join(projectDir, ".codex", "agents"), join(home, ".codex", "agents")]) {
    const file = join(dir, `${name}.toml`);
    if (existsSync(file)) return readCodexAgent(file).agent;
  }
  return { program: "claude" };
}

/**
 * The agent of each member of the team. A member with a `harness` line and no agent file is a plain
 * session on that program. A harness line on a member with an agent file is a problem, and the
 * member keeps its file's program.
 */
export function resolveTeam(team: Team, projectDir: string): { agents: Record<string, ResolvedAgent>; problems: string[] } {
  const agents: Record<string, ResolvedAgent> = {};
  const problems: string[] = [];
  for (const [name, member] of Object.entries(team.members)) {
    const agent = resolveAgent(member.agent ?? name, projectDir);
    if (member.harness !== undefined && agent.file !== undefined) problems.push(`\`harness\` of ${name}: ${agentFileText(name, agent)}`);
    agents[name] = member.harness !== undefined && agent.file === undefined ? { program: member.harness } : agent;
  }
  return { agents, problems };
}
