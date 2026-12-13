// Where Claude Code is, which version the SDK needs, the environment a step runs in, how long a
// step waits for a tell's turn, and how a step starts it.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import { compareVersions, programVersion, type ProgramInfo } from "../lookup.js";
import type { Account } from "../types.js";

export const CLAUDE: ProgramInfo = {
  name: "Claude Code",
  command: "claude",
  variable: "CLAUDE_CODE_EXECUTABLE",
  launcher: "/@anthropic-ai/claude-code/",
  install: "npm install -g @anthropic-ai/claude-code",
};

let floor: string | undefined;

/** The oldest Claude Code the SDK works with: its own claudeCodeVersion. */
function claudeFloor(): string {
  if (floor) return floor;
  const entry = createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk");
  const pkg = JSON.parse(readFileSync(join(dirname(entry), "package.json"), "utf8")) as { version: string; claudeCodeVersion: string };
  floor = pkg.claudeCodeVersion;
  return floor;
}

export async function claudeVersion(path: string): Promise<{ version?: string; problem?: string }> {
  const version = await programVersion(path);
  if (!version) return { problem: `${path} --version printed no version. Check that it is Claude Code.` };
  const needed = claudeFloor();
  if (compareVersions(version, needed) < 0) {
    return { version, problem: `Claude Code ${version} is older than ${needed}, which the adapter needs. Update it with \`${CLAUDE.install}\` or \`claude update\`.` };
  }
  return { version };
}

/** Claude Code's folder variable and login token in env. */
export function claudeLogin(env: Record<string, string | undefined> = process.env) {
  const value = env.CLAUDE_CONFIG_DIR || undefined;
  const token = env.CLAUDE_CODE_OAUTH_TOKEN || undefined;
  return { variable: "CLAUDE_CONFIG_DIR", ...(value ? { value } : {}), folder: value ?? join(homedir(), ".claude"), ...(token ? { token } : {}) };
}

/**
 * How long a step reads on with no frame while only a tell that Claude Code has neither run nor
 * ended keeps it open (DESIGN.md decision 118). The tell then ends, and the engine sends it as the
 * next turn.
 */
const TELL_WAIT_MS = 60_000;

/** How long a step waits for a pending tell's turn: SOUS_TELL_WAIT_MS in env when it is a number above 0, which tests set, else TELL_WAIT_MS. */
export function tellWaitMs(env: Record<string, string | undefined> = process.env): number {
  const set = Number(env.SOUS_TELL_WAIT_MS);
  return set > 0 ? set : TELL_WAIT_MS;
}

/**
 * Where Claude Code looks for skills and its settings file in env, HOME included. mcp is the
 * .claude.json it keeps its MCP servers in: inside CLAUDE_CONFIG_DIR when that is set, else in
 * the home, next to the .claude folder rather than in it.
 */
export function claudePlaces(env: Record<string, string | undefined> = process.env) {
  const home = env.HOME || homedir();
  const folder = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  return { skills: join(folder, "skills"), settings: join(folder, "settings.json"), mcp: join(env.CLAUDE_CONFIG_DIR || home, ".claude.json") };
}

/**
 * The environment of one step. It starts from the caller's, since it replaces the whole
 * environment, with the step's own variables over it, then puts the step on its account.
 */
export function claudeEnv(account: Account | undefined, base: Record<string, string | undefined> = process.env, stepEnv: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, ...stepEnv };
  if (!account) return env;
  put(env, "CLAUDE_CONFIG_DIR", account.folder);
  put(env, "CLAUDE_CODE_OAUTH_TOKEN", account.token);
  // Claude Code takes these over a login token, so a named login removes them.
  if (account.named) {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  return env;
}

function put(env: Record<string, string | undefined>, name: string, value: string | undefined) {
  if (value === undefined || value === "") delete env[name];
  else env[name] = value;
}

/**
 * Starts Claude Code for the SDK's spawnClaudeCodeProcess, so the adapter can wait for the process
 * to exit. Each piece of its stderr goes to stderr, since the SDK reads none from a process it did
 * not start.
 */
export function spawnClaude(options: SpawnOptions, stderr: (text: string) => void): ChildProcessWithoutNullStreams {
  const child = spawn(options.command, options.args, { cwd: options.cwd, env: options.env, signal: options.signal, windowsHide: true });
  child.stderr.setEncoding("utf8").on("data", stderr);
  return child;
}
