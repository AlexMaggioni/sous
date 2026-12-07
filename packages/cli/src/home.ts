// sous's home: SOUS_HOME, else ~/.sous. It holds config.json, the runs, the worktrees and the
// saved workflows. Only this file picks the home.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** The package's version. src/ and dist/ both sit one folder below package.json. */
export const VERSION = (createRequire(import.meta.url)("../package.json") as { version: string }).version;

export interface HomePaths {
  home: string;
  /** config.json: { claudePath, codexPath }, where to find the programs. */
  config: string;
  /** One folder per run. */
  runs: string;
  /** One git worktree per run, when the project is a git repository. */
  worktrees: string;
  /** Saved workflows, looked at after the project's .sous/workflows. */
  workflows: string;
}

/** The person's home folder, where ~/.claude/agents and ~/.codex/agents are. */
export const userHome = (): string => homedir();

/** The home's paths. The home is `home`, else SOUS_HOME, else ~/.sous. */
export function homePaths(home: string = process.env.SOUS_HOME || join(homedir(), ".sous")): HomePaths {
  return { home, config: join(home, "config.json"), runs: join(home, "runs"), worktrees: join(home, "worktrees"), workflows: join(home, "workflows") };
}

/**
 * Makes a relative SOUS_HOME absolute in this process's environment, so a worker, an agent or a
 * git hook that starts in another folder, such as a run that sous serve fires, finds the same home.
 */
export function pinHome(): void {
  if (process.env.SOUS_HOME) process.env.SOUS_HOME = resolve(process.env.SOUS_HOME);
}

/** Who calls sous: a member of a run, from SOUS_MEMBER and SOUS_RUN_ID. */
export interface MemberMark {
  member: string;
  /** The run's id, or "" when SOUS_RUN_ID is unset or empty. No run has that id. */
  run: string;
}

/** The member a run's process names, or undefined when SOUS_MEMBER is unset or empty: the person calls. */
export function memberMark(): MemberMark | undefined {
  const member = process.env.SOUS_MEMBER;
  if (!member) return undefined;
  return { member, run: process.env.SOUS_RUN_ID ?? "" };
}

/** The variables that mark a member's process. */
const MARK = ["SOUS_MEMBER", "SOUS_RUN_ID"] as const;

/** A copy of this process's environment without the member mark, as the person's own shell has it. */
export function personEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of MARK) delete env[name];
  return env;
}

/** Removes the member mark from this process's environment, so what it starts from now on goes without it. */
export function forgetMemberMark(): void {
  for (const name of MARK) delete process.env[name];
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

export interface Config {
  /** The claude program, after CLAUDE_CODE_EXECUTABLE. */
  claudePath?: string;
  /** The codex program, after CODEX_PATH. */
  codexPath?: string;
}

/** The home's config.json, or {} when there is none. A file that is not JSON throws, naming it. */
export function readConfig(paths: HomePaths): Config {
  if (!existsSync(paths.config)) return {};
  try {
    const data = JSON.parse(readFileSync(paths.config, "utf8")) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    const config: Config = {};
    if (text(data.claudePath)) config.claudePath = text(data.claudePath);
    if (text(data.codexPath)) config.codexPath = text(data.codexPath);
    return config;
  } catch (error) {
    throw new Error(`${paths.config} is not JSON: ${(error as Error).message}`);
  }
}
