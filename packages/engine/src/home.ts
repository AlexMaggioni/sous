// sous's home: SOUS_HOME, else ~/.sous. It holds config.json, the runs, the
// worktrees, the saved workflows and agents, and the server's files. Only this file picks the home
// and reads the environment, and it reads the user's config.json.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { joined, unreadable } from "./errors.js";

/** The package's version. src/ and dist/ both sit one folder below package.json. */
export const VERSION = (createRequire(import.meta.url)("../package.json") as { version: string }).version;

/** The home's folder in the person's home folder (design 13). */
const HOME_FOLDER = ".sous";

/** The server's port when config.json names none (design 13). */
const DEFAULT_PORT = 4318;

export interface HomePaths {
  home: string;
  /** config.json: where to find the programs, the server's port, notifications and the user's defaults. */
  config: string;
  /** One folder per run. */
  runs: string;
  /** The git worktrees sous makes for runs and helpers. */
  worktrees: string;
  /** Saved workflows, looked at after the project's .sous/workflows. */
  workflows: string;
  /** Saved agent files, looked at after the project's .sous/agents (design 4.2). */
  agents: string;
  /** server.json: the running server's process id, address, token and version (design 9.2). */
  server: string;
  /** What the server printed. */
  serverLog: string;
  /** secrets.env: the person's named secrets, NAME=value lines that a step's `secrets` setting names (triggers design 8.4). */
  secrets: string;
}

/** The person's home folder, where ~/.claude/agents and ~/.codex/agents are. */
export const userHome = (): string => homedir();

/** The home's paths. The home is `home`, else SOUS_HOME, else ~/.sous. */
export function homePaths(home: string = process.env.SOUS_HOME || join(homedir(), HOME_FOLDER)): HomePaths {
  return {
    home,
    config: join(home, "config.json"),
    runs: join(home, "runs"),
    worktrees: join(home, "worktrees"),
    workflows: join(home, "workflows"),
    agents: join(home, "agents"),
    server: join(home, "server.json"),
    serverLog: join(home, "server.log"),
    secrets: join(home, "secrets.env"),
  };
}

/**
 * Makes a relative SOUS_HOME absolute in this process's environment, so a worker, an agent or a
 * script that starts in another folder finds the same home.
 */
export function pinHome(): void {
  if (process.env.SOUS_HOME) process.env.SOUS_HOME = resolve(process.env.SOUS_HOME);
}

/** The variables that mark an entry's process: the run's id and the entry's path. */
const MARK = ["SOUS_RUN_ID", "SOUS_ENTRY"] as const;

/** A copy of this process's environment without the entry mark, as the person's own shell has it. */
export function personEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of MARK) delete env[name];
  return env;
}

/** The variables of this process that `names` lists and that are set and not empty, in the order of `names`. */
export function keptEnv(names: readonly string[]): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name];
    if (value) kept[name] = value;
  }
  return kept;
}

/** Makes the home's folders. */
export function ensureHome(paths: HomePaths): HomePaths {
  for (const dir of [paths.runs, paths.worktrees]) mkdirSync(dir, { recursive: true });
  return paths;
}

/** An MCP server in a layer of defaults, by the keys the file writes. `false` drops a server of that name from a lower layer. */
export type McpServerSetting = false | { command: string; args?: string[]; env?: Record<string, string> } | { url: string; headers?: Record<string, string> };

/** Whether a step's agent may start helpers (design 8.3): a mode, or the mode with its caps. */
export type HelpersSetting = HelpersMode | { mode?: HelpersMode; max?: number; depth?: number };

/** `on` lets the agent start helpers, `off` refuses them, and `ask` waits for the person's approval of each. */
export type HelpersMode = "off" | "on" | "ask";

/** A layer of settings for agent steps, by the keys the file writes (design 4.4). Each key is left out when the layer does not set it. */
export interface Defaults {
  /** The agent of a step that names none. */
  agent?: string;
  harness?: "claude" | "codex";
  model?: string;
  effort?: string;
  /** Skills the session may use, by name. */
  skills?: string[];
  /** MCP servers for the session, by name. */
  mcp_servers?: Record<string, McpServerSetting>;
  /** Tool names the session may use, and tool names it may not. */
  tools?: { allow?: string[]; deny?: string[] };
  helpers?: HelpersSetting;
  /** Named secrets of secrets.env the step gets as variables, by name. */
  secrets?: string[];
}

/** The user's config.json, with the values sous uses when the file leaves a key out. */
export interface Config {
  /** The claude program, after CLAUDE_CODE_EXECUTABLE. */
  claudePath?: string;
  /** The codex program, after CODEX_PATH. */
  codexPath?: string;
  /** The port the server listens on. */
  port: number;
  /** Whether the server notifies the person when a run waits for them or ends (design 9.4). */
  notifications: boolean;
  /** The user's layer of defaults, the lowest of the five. */
  defaults: Defaults;
  /** How many runs of one project may work at once, for a project whose .sous/config.json sets none. */
  concurrency?: number;
}

/**
 * The home's config.json, with the default of each key it leaves out. A file that cannot be read,
 * is not JSON, or holds a value of the wrong type throws a sentence that names the file. Keys sous
 * does not read, such as those of the old sous's config.json, are left alone.
 */
export function readConfig(paths: HomePaths): Config {
  const config: Config = { port: DEFAULT_PORT, notifications: true, defaults: {} };
  if (!existsSync(paths.config)) return config;
  let source: string;
  try {
    source = readFileSync(paths.config, "utf8");
  } catch (error) {
    throw new Error(unreadable(paths.config, error));
  }
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error(`${paths.config} is not JSON: ${(error as Error).message}`);
  }
  if (!isObject(data)) throw new Error(`${paths.config} must hold a JSON object.`);
  const file = paths.config;
  const path = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  if (path(data.claudePath)) config.claudePath = path(data.claudePath);
  if (path(data.codexPath)) config.codexPath = path(data.codexPath);
  if (data.port !== undefined) {
    if (!(Number.isInteger(data.port) && (data.port as number) >= 1 && (data.port as number) <= 65535)) throw wrong("port", file, "must be a whole number from 1 to 65535.");
    config.port = data.port as number;
  }
  if (data.notifications !== undefined) {
    if (typeof data.notifications !== "boolean") throw wrong("notifications", file, "must be true or false.");
    config.notifications = data.notifications;
  }
  if (data.defaults !== undefined) config.defaults = readDefaults(data.defaults, "defaults", file);
  if (data.concurrency !== undefined) {
    if (!isConcurrency(data.concurrency)) throw wrong("concurrency", file, "must be a whole number of at least 1.");
    config.concurrency = data.concurrency;
  }
  return config;
}

/** True for a `concurrency` value: a whole number of at least 1. */
export const isConcurrency = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1;

/** The keys a layer of defaults takes, in the order of design 4.4. */
const DEFAULT_KEYS = ["agent", "harness", "model", "effort", "skills", "mcp_servers", "tools", "helpers", "secrets"] as const;
const HELPER_MODES: readonly string[] = ["off", "on", "ask"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The error for the value at `key` of `file`: "<key> in <file> <what>". */
const wrong = (key: string, file: string, what: string): Error => new Error(`${key} in ${file} ${what}`);

/** Checks that `value`, at `key` of `file`, is an object with no key outside `keys`. */
function objectOf(value: unknown, keys: readonly string[], key: string, file: string): Record<string, unknown> {
  if (!isObject(value)) throw wrong(key, file, "must be an object.");
  const other = Object.keys(value).find((name) => !keys.includes(name));
  if (other !== undefined) throw wrong(key, file, `has the key ${other}, which is not one of ${joined(keys)}.`);
  return value;
}

function text(value: unknown, key: string, file: string): string {
  if (typeof value !== "string" || !value) throw wrong(key, file, "must be a string that is not empty.");
  return value;
}

function names(value: unknown, key: string, file: string): string[] {
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && name)) throw wrong(key, file, "must be a list of strings that are not empty.");
  return value as string[];
}

/** A name a secret may have: a variable name. */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The secrets' names at `key` of `file`: a list of variable names, none starting with SOUS_, which sous keeps for its own variables. */
function variableNames(value: unknown, key: string, file: string): string[] {
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && VARIABLE.test(name))) {
    throw wrong(key, file, "must be a list of variable names, each of letters, digits and underscores and not starting with a digit.");
  }
  const own = (value as string[]).find((name) => name.startsWith("SOUS_"));
  if (own) throw wrong(key, file, `names ${own}. A secret's name may not start with SOUS_, which sous keeps for its own variables.`);
  return value as string[];
}

function strings(value: unknown, key: string, file: string): string[] {
  if (!Array.isArray(value) || !value.every((one) => typeof one === "string")) throw wrong(key, file, "must be a list of strings.");
  return value as string[];
}

function stringsByName(value: unknown, key: string, file: string): Record<string, string> {
  if (!isObject(value) || !Object.values(value).every((one) => typeof one === "string")) throw wrong(key, file, "must be an object of strings.");
  return value as Record<string, string>;
}

function count(value: unknown, key: string, file: string): number {
  if (!(Number.isInteger(value) && (value as number) >= 0)) throw wrong(key, file, "must be a whole number of 0 or more.");
  return value as number;
}

/** The name of `name` inside `key`: "<key>.<name>", or `name` alone when `key` is empty. */
const at = (key: string, name: string): string => (key ? `${key}.${name}` : name);

/**
 * A layer of defaults at `key` of `file`, checked key by key. A key of "" reads a layer that is the
 * file's own top level, such as an agent file's settings, so each sentence names the plain key.
 * A wrong value throws a sentence that names the key and the file.
 */
export function readDefaults(value: unknown, key: string, file: string): Defaults {
  const data = objectOf(value, DEFAULT_KEYS, key, file);
  const defaults: Defaults = {};
  for (const name of ["agent", "model", "effort"] as const) if (data[name] !== undefined) defaults[name] = text(data[name], at(key, name), file);
  if (data.harness !== undefined) {
    if (data.harness !== "claude" && data.harness !== "codex") throw wrong(at(key, "harness"), file, 'must be "claude" or "codex".');
    defaults.harness = data.harness;
  }
  if (data.skills !== undefined) defaults.skills = names(data.skills, at(key, "skills"), file);
  if (data.mcp_servers !== undefined) {
    if (!isObject(data.mcp_servers)) throw wrong(at(key, "mcp_servers"), file, "must be an object.");
    defaults.mcp_servers = Object.fromEntries(Object.entries(data.mcp_servers).map(([name, server]) => [name, readServer(server, at(key, `mcp_servers.${name}`), file)]));
  }
  if (data.tools !== undefined) {
    const tools = objectOf(data.tools, ["allow", "deny"], at(key, "tools"), file);
    defaults.tools = {};
    for (const list of ["allow", "deny"] as const) if (tools[list] !== undefined) defaults.tools[list] = names(tools[list], at(key, `tools.${list}`), file);
  }
  if (data.helpers !== undefined) defaults.helpers = readHelpers(data.helpers, at(key, "helpers"), file);
  if (data.secrets !== undefined) defaults.secrets = variableNames(data.secrets, at(key, "secrets"), file);
  return defaults;
}

/** An MCP server at `key` of `file`: false, a stdio server with a command, or an HTTP server with a url. */
function readServer(value: unknown, key: string, file: string): McpServerSetting {
  if (value === false) return false;
  if (!isObject(value) || (value.command === undefined && value.url === undefined)) throw wrong(key, file, "must be false, or an object with a command or a url.");
  if (value.command !== undefined) {
    objectOf(value, ["command", "args", "env"], key, file);
    const stdio: { command: string; args?: string[]; env?: Record<string, string> } = { command: text(value.command, `${key}.command`, file) };
    if (value.args !== undefined) stdio.args = strings(value.args, `${key}.args`, file);
    if (value.env !== undefined) stdio.env = stringsByName(value.env, `${key}.env`, file);
    return stdio;
  }
  objectOf(value, ["url", "headers"], key, file);
  const http: { url: string; headers?: Record<string, string> } = { url: text(value.url, `${key}.url`, file) };
  if (value.headers !== undefined) http.headers = stringsByName(value.headers, `${key}.headers`, file);
  return http;
}

/** The helpers setting at `key` of `file`: a mode, or an object with a mode and its caps. */
function readHelpers(value: unknown, key: string, file: string): HelpersSetting {
  if (typeof value === "string" && HELPER_MODES.includes(value)) return value as HelpersMode;
  if (!isObject(value)) throw wrong(key, file, 'must be "off", "on" or "ask", or an object with mode, max and depth.');
  const data = objectOf(value, ["mode", "max", "depth"], key, file);
  const helpers: { mode?: HelpersMode; max?: number; depth?: number } = {};
  if (data.mode !== undefined) {
    if (typeof data.mode !== "string" || !HELPER_MODES.includes(data.mode)) throw wrong(`${key}.mode`, file, 'must be "off", "on" or "ask".');
    helpers.mode = data.mode as HelpersMode;
  }
  if (data.max !== undefined) helpers.max = count(data.max, `${key}.max`, file);
  if (data.depth !== undefined) helpers.depth = count(data.depth, `${key}.depth`, file);
  return helpers;
}
