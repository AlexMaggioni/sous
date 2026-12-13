// The variables a run adds to its turns. `--env-file <path>` saves the file's path with the run,
// and each turn reads the file when it starts. A program that a turn keeps open runs the session's
// next turn only when that turn's variables are the same, so a changed file, other secrets or
// another entry's SOUS_ENTRY start a new program that has them.
//
// The file takes NAME=value lines. A line may start with `export`, a value may be in quotes, and a
// line that is empty or starts with # is skipped. Carried from sous 0.2.0's packages/cli/src/env.ts. The
// project's .sous/secrets.env, in the same form, reaches only scripts, never a session.
//
// `${NAME}` in an MCP server's env or headers is read from the run's environment at the turn's
// start: the person's variables, then those of the env file (design 4.1), then the named secrets.
//
// The person's named secrets are in ~/.sous/secrets.env, in the same form (triggers design 8.4).
// A step gets those its `secrets` setting names: a session's process and its MCP servers' `${NAME}`,
// and a script's process. Each turn and each script reads the values when it starts, and sous
// writes them nowhere. The project's .sous/secrets.env and this file are not merged.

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

/**
 * The variables of the person's secrets file, or none when there is no file. A file sous cannot
 * read throws one sentence that names it, and no value.
 */
function readSecrets(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    if (code === "EACCES" || code === "EPERM") throw new Error(`sous cannot read ${file}: permission denied. Run chmod 600 ${file}.`);
    throw new Error(`sous cannot read ${file}: ${code ?? "unknown error"}.`);
  }
  return parseEnv(text);
}

/** The names of the person's secrets file, ~/.sous/secrets.env, or none when there is no file. It keeps no value. */
export function secretNames(file: string): Set<string> {
  return new Set(Object.keys(readSecrets(file)));
}

/**
 * The values of the secrets `names` lists, read from the person's secrets file now, in the order of
 * `names`. A name the file lacks throws a sentence that names it and the file, and no value.
 */
export function namedSecrets(file: string, names: readonly string[]): Record<string, string> {
  if (names.length === 0) return {};
  const values = readSecrets(file);
  const out: Record<string, string> = {};
  for (const name of names) {
    if (!Object.hasOwn(values, name)) throw new Error(`The secret ${name} is not in ${file}.`);
    out[name] = values[name]!;
  }
  return out;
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
