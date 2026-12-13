// The catalog's part of the sous API contract (design 9.3): GET /catalog, and the calls for one
// workflow, agent, skill or MCP server, with what each answers. It is apart from contract.ts only to
// keep each file short, and imports nothing but contract.ts's types. The package's entry exports
// both, so a client takes these types from @sous-run/sdk as it takes the rest.

import type { Avatar, StepView } from "./contract.js";

/** The query of GET /catalog and of the calls for one workflow, agent, skill or MCP server. */
export interface ProjectQuery {
  /** The project folder whose files count beside the user's. */
  project?: string;
}

/** The answer of GET /catalog: what a run in the project can use. */
export interface Catalog {
  /** Claude Code and Codex, each with its models and efforts. */
  harnesses: HarnessRow[];
  /** The workflows of the project and of the home. */
  workflows: WorkflowRow[];
  /** The agents of the project and of the home. */
  agents: AgentRow[];
  /** The skills each program finds. */
  skills: SkillRow[];
  /** The MCP servers each program's config names. */
  mcp: McpRow[];
}

/** A program sous runs sessions on. */
export interface HarnessRow {
  /** The program. */
  name: "claude" | "codex";
  /** True when the program is found, logged in and lists its models. */
  ready: boolean;
  /** The program's version, when it is found. */
  version?: string;
  /** The models it offers. */
  models: string[];
  /** The reasoning efforts it takes. */
  efforts: string[];
  /** What is wrong and what to do, when it is not ready. */
  problem?: string;
}

/** An input of a workflow. */
export interface InputView {
  /** The input's name. */
  name: string;
  /** The type of its value. */
  type: "string" | "number" | "boolean";
  /** True when a run must give it. */
  required: boolean;
  /** Its default value, as text. */
  default?: string;
  /** What it is for. */
  description?: string;
}

/** A workflow a run can use. */
export interface WorkflowRow {
  /** The workflow's name. */
  name: string;
  /** Its file. */
  file: string;
  /** Its one line for the catalog. */
  description?: string;
  /** Its inputs. */
  inputs: InputView[];
  /** How many problems `sous check` finds in it. */
  problems: number;
  /** How many warnings `sous check` gives for it. */
  warnings: number;
}

/** The answer of GET /workflows/<name>. */
export interface WorkflowView extends Omit<WorkflowRow, "problems" | "warnings"> {
  /** What `sous check` finds wrong. With any, the workflow does not run. */
  problems: string[];
  /** What `sous check` warns about. */
  warnings: string[];
  /** Its steps as a graph: each step with its exits, idle and with no entries. Empty when it has problems. */
  steps: StepView[];
  /** The file's text, with known credentials hidden. */
  source: string;
}

/** An agent a step can name. */
export interface AgentRow {
  /** The agent's name. */
  name: string;
  /** Its file. */
  file: string;
  /** The program it runs on. */
  harness: "claude" | "codex";
  /** Its one line for the catalog. */
  description?: string;
  /** Its avatar. */
  avatar: Avatar;
  /** Its model, when its file names one. */
  model?: string;
}

/** The answer of GET /agents/<name>. */
export interface AgentView extends AgentRow {
  /**
   * Its avatar, which of its keys sous picked from the name since the line left them out or got
   * them wrong, and the avatar line as its file writes it, when it has one.
   */
  avatar: Avatar & { picked: { shape: boolean; color: boolean }; line?: string };
  /** Its reasoning effort, when its file names one. */
  effort?: string;
  /** The skills it may use, by name. */
  skills: string[];
  /** Its MCP servers, by name. */
  mcpServers: string[];
  /** The tools it may use, and those it may not. */
  tools: { allow: string[]; deny: string[] };
  /** Its role instructions, with known credentials hidden. */
  instructions: string;
  /** What is wrong in its file. */
  problems: string[];
  /** The workflows of the project and the home with a step that names it, by name, each with its description. */
  usedBy: Array<{ name: string; description?: string }>;
}

/** A skill a session can use. */
export interface SkillRow {
  /** The skill's name. */
  name: string;
  /** Its SKILL.md. */
  file: string;
  /** The program whose folder holds it. */
  harness: "claude" | "codex";
  /** Its description. */
  description?: string;
}

/** The answer of GET /skills/<name>. */
export interface SkillView extends SkillRow {
  /** Its text, with known credentials hidden. */
  body: string;
}

/** An MCP server the person configured for a program. */
export interface McpRow {
  /** The server's name. */
  name: string;
  /** The config file that names it. */
  file: string;
  /** The program that reads that file. */
  harness: "claude" | "codex";
  /** A server sous starts, or one it reaches by its URL. */
  kind: "stdio" | "http";
}

/** The answer of GET /mcp/<name>. */
export interface McpView extends McpRow {
  /** The command and its arguments, or the URL, with known credentials hidden. */
  address: string;
}
