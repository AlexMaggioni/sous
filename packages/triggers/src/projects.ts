// A project's trigger file on disk: its real path, and .sous/triggers.yaml read again only when
// the file's modification time or size changed. A project with no trigger file has no triggers.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { readTriggerFile, type TriggerFile } from "./file.js";

/** The real path of a project folder, or a sentence when it is not one. */
export function realProject(project: unknown): { project: string } | { problem: string } {
  if (typeof project !== "string" || !project) return { problem: "The call needs project, the project folder." };
  try {
    const real = realpathSync(project);
    if (!statSync(real).isDirectory()) return { problem: `${project} is not a folder.` };
    return { project: real };
  } catch {
    return { problem: `${project} is not a folder.` };
  }
}

/** Reads each project's trigger file, and keeps what it read until the file changes. */
export function projectFiles() {
  const read = new Map<string, { stamp: string; file: TriggerFile }>();
  return {
    /** The trigger file of a project, by its real path. */
    of(project: string): TriggerFile {
      const path = join(project, ".sous", "triggers.yaml");
      let stamp = "none";
      try {
        const stat = statSync(path);
        stamp = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        // No trigger file: no triggers.
      }
      const cached = read.get(project);
      if (cached?.stamp === stamp) return cached.file;
      let file: TriggerFile = { triggers: [], problems: [] };
      if (stamp !== "none") {
        try {
          file = readTriggerFile(readFileSync(path, "utf8"));
        } catch (error) {
          file = { triggers: [], problems: [`.sous/triggers.yaml does not read: ${(error as Error).message}`] };
        }
      }
      read.set(project, { stamp, file });
      return file;
    },
  };
}

/** The trigger files of a part. */
export type ProjectFiles = ReturnType<typeof projectFiles>;
