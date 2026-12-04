// The variables a run adds to its turns and its route commands.
//
// - `sous run --env-file <path>` saves the file's path with the run. Each turn and each route
//   command reads the file when it starts. A program that a turn keeps open for the member's next
//   turns keeps the variables it started with, so a changed file reaches the programs started
//   after the change, such as after a resume, and the route commands.
// - The project's .sous/secrets.env reaches route commands only, never an agent's session.
//
// Both files take NAME=value lines. A line may start with `export`, a value may be in quotes, and
// a line that is empty or starts with # is skipped. parseEnv is copied from loadSecrets in the old
// engine's runs/home.ts, which the switch deleted.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunRecord } from "./store.js";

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

/** The variables a route's command gets on top of the person's: the project's secrets, then the run's --env-file. */
export function commandEnv(record: Pick<RunRecord, "envFile" | "projectDir">): Record<string, string> {
  const secrets = join(record.projectDir, ".sous", "secrets.env");
  return { ...(existsSync(secrets) ? parseEnv(readFileSync(secrets, "utf8")) : {}), ...runEnv(record) };
}
