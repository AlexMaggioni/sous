// What sous2 reads of the machine's environment: its home, its own command and version, the agent
// that calls it, and where each program loads skills from. It is the only file of the CLI that
// reads the environment or the user's home folder. The rest takes these as values.

import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { connect, type Client } from "@sous-run/sdk/node";

/** The version of this sous2, from its package.json. src/ and dist/ both sit one folder below it. */
export const VERSION: string = (createRequire(import.meta.url)("../package.json") as { version: string }).version;

/** The home's folder in the person's home folder, until the switch (design 13). */
const HOME_FOLDER = ".sous2";

/**
 * The sous home: SOUS_HOME, else ~/.sous2. A relative SOUS_HOME is read from the folder sous2
 * runs in, and written back whole, so the server and the workers this process starts find the
 * same home from any folder.
 */
export const home: string = resolve(process.env.SOUS_HOME || join(homedir(), HOME_FOLDER));
process.env.SOUS_HOME = home;

/**
 * The words that run this program: Node.js, its options and this script. connect starts the
 * server with them, and the server writes them in the Join line, so neither depends on the PATH
 * (design 10.3).
 */
export const ownCommand: string[] = [process.execPath, ...process.execArgv, process.argv[1]!];

/** The client of this home's server, which connect starts when none answers. */
export const client = (): Promise<Client> => connect({ home, command: ownCommand });

/** This process's environment, with these variables over it, for a program sous2 runs. */
export const environment = (over: Record<string, string>): NodeJS.ProcessEnv => ({ ...process.env, ...over });

/**
 * The entry of the agent that calls sous2 about its own run: SOUS_ENTRY, when SOUS_RUN_ID is that
 * run. A person's call, or an agent's call about another run, has none.
 */
export function agentEntry(run: string): string | undefined {
  const entry = process.env.SOUS_ENTRY;
  return process.env.SOUS_RUN_ID === run && entry ? entry : undefined;
}

/**
 * The folders each program loads its skills from, as the harnesses find them: Claude Code's in
 * CLAUDE_CONFIG_DIR or ~/.claude, and Codex's in ~/.agents whatever CODEX_HOME says.
 */
export function skillFolders(): Record<"claude" | "codex", string> {
  const user = process.env.HOME || homedir();
  return {
    claude: join(process.env.CLAUDE_CONFIG_DIR || join(user, ".claude"), "skills"),
    codex: join(user, ".agents", "skills"),
  };
}
