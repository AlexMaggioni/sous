// The files of the triggers part under the sous home (triggers design 11), and the key of a
// trigger. The part gets the home folder from its factory, so every path here starts from it.
// This is the one file of the package that may read process.env or call homedir(). Pure: no file
// is read or written here.

import { createHash } from "node:crypto";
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
    /** The named secrets, which a later ticket reads. */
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
