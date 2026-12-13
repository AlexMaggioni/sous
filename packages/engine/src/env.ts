// The variables a run adds to its turns. `--env-file <path>` saves the file's path with the run,
// and each turn reads the file when it starts. A program that a turn keeps open for the session's
// next turns keeps the variables it started with, so a changed file reaches the programs started
// after the change, such as after a resume.
//
// The file takes NAME=value lines. A line may start with `export`, a value may be in quotes, and a
// line that is empty or starts with # is skipped. Carried from sous 0.2.0's packages/cli/src/env.ts. The
// project's .sous/secrets.env, in the same form, reaches only scripts, never a session.
//
// `${NAME}` in an MCP server's env or headers is read from the run's environment at the turn's
// start: the person's variables, then those of the env file (design 4.1).

import type { McpServer } from "@sous-run/harnesses";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunRecord } from "./record.js";

/** The variables of an env file's text. */
function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2]!.trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length > 1) || (value.startsWith("'") && value.endsWith("'") && value.length > 1)) value = value.slice(1, -1);
    out[match[1]!] = value;
  }
  return out;
}

/** The variables of the run's --env-file, or none. A file that is gone throws, naming it. */
export function runEnv(record: Pick<RunRecord, "envFile">): Record<string, string> {
  if (record.envFile === undefined) return {};
  if (!existsSync(record.envFile)) throw new Error(`The run's --env-file ${record.envFile} is gone.`);
  return parseEnv(readFileSync(record.envFile, "utf8"));
}

/** The variables of the project's .sous/secrets.env, or none when it has no such file. */
export function secretsEnv(projectDir: string): Record<string, string> {
  const file = join(projectDir, ".sous", "secrets.env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

/** `text` with each `${NAME}` read from `env`. A name `env` lacks reads as empty. */
const fill = (text: string, env: Record<string, string | undefined>): string => text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_all, name: string) => env[name] ?? "");

const fillAll = (values: Record<string, string>, env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, fill(value, env)]));

/** The servers with each `${NAME}` of a stdio server's env and an HTTP server's headers read from `env`. */
export function fillServers(servers: McpServer[] | undefined, env: Record<string, string | undefined>): McpServer[] | undefined {
  return servers?.map((server) => {
    if (server.type === "stdio") return server.env ? { ...server, env: fillAll(server.env, env) } : server;
    return server.headers ? { ...server, headers: fillAll(server.headers, env) } : server;
  });
}
