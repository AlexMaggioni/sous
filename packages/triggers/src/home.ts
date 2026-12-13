// The files of the triggers part under the sous home (triggers design 11), the key of a trigger,
// and the named secrets of ~/.sous/secrets.env (design 8.4, choice 28). The part gets the home
// folder from its factory, so every path here starts from it. This is the one file of the package
// that may read process.env or call homedir(). It reads the environment only for a connector
// program's base. It reads secrets.env and writes nothing.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The paths of the triggers part's files under the home folder `home`. */
export function homeFiles(home: string) {
  const dir = join(home, "triggers");
  return {
    dir,
    /** The triggers turned on, with their project and the time. */
    on: join(dir, "on.json"),
    /** The delivery log, one JSON line per delivery. */
    log: join(dir, "log.jsonl"),
    /** A trigger's seen ids, its clock's last minute and the problem it last logged. */
    state: (key: string) => join(dir, "state", `${key}.json`),
    /** A trigger's last 50 deliveries, whole. */
    saved: (key: string) => join(dir, "saved", `${key}.jsonl`),
    /** Each trigger's work items, with the runs each started. */
    items: join(dir, "items.json"),
    /** Each run a trigger started that the part follows, with its reports to send. */
    reports: join(dir, "reports.json"),
    /** The named secrets, one NAME=value per line. */
    secrets: join(home, "secrets.env"),
    /** The folder of the installed npm connectors. */
    connectors: join(home, "connectors"),
    /**
     * The folder of the npm connector `name` at `version`: `<name>@<version>` under the connectors
     * folder. A scoped name keeps its scope, with a plus in place of its slash.
     */
    connector: (name: string, version: string) => join(home, "connectors", `${name.replace("/", "+")}@${version}`),
  };
}

/** The server's environment, which a connector program's environment starts from (design 6.1). */
export function serverEnv(): Record<string, string | undefined> {
  return process.env;
}

/** The first 8 hex characters of the SHA-256 of a project's real path: the project in a webhook's address and a tag. */
export function projectHash(project: string): string {
  return createHash("sha256").update(project).digest("hex").slice(0, 8);
}

/** A trigger's key, the name of its files: the project's hash, a dash and the trigger's name. */
export function triggerKey(hash: string, name: string): string {
  return `${hash}-${name}`;
}

/**
 * The values of an env file's text by their names, as the engine reads its env files: NAME=value
 * lines, each may start with `export`, a value may be in quotes, and a line that is empty or starts
 * with # is skipped. Pure.
 */
function parseSecrets(text: string): Record<string, string> {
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

/**
 * The named secrets of the home folder `home`, read now, or none when it has no secrets.env. A
 * secrets.env that cannot be read gives its problem in a sentence that names the file and holds no
 * value of it.
 */
export function readSecrets(home: string): { secrets: Record<string, string> } | { problem: string } {
  const file = homeFiles(home).secrets;
  try {
    return { secrets: parseSecrets(readFileSync(file, "utf8")) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { secrets: {} };
    return { problem: `${file} cannot be read${code ? ` (${code})` : ""}, so sous has none of its named secrets now.` };
  }
}

/**
 * The values of the secrets `names`, from what readSecrets gave for the home `home`. A secrets.env
 * that could not be read throws its problem, and a name the file lacks throws a sentence that names
 * the secret and the file, never a value.
 */
export function namedSecrets(home: string, read: { secrets: Record<string, string> } | { problem: string }, names: string[]): Record<string, string> {
  if ("problem" in read) throw new Error(read.problem);
  const given: Record<string, string> = {};
  for (const name of names) {
    const value = read.secrets[name];
    if (value === undefined) throw new Error(`The trigger names the secret ${name}, and ${homeFiles(home).secrets} has no ${name}.`);
    given[name] = value;
  }
  return given;
}
