// sous init (design 11.1): writes the example of design 3.1 in a project, the workflows ticket and
// wrap-up, the agents planner, implementer and reviewer, and the test script. It never overwrites
// a file. The files ship in the engine package's templates folder.

import type { InitResult } from "@sous-run/sdk";
import { copyFileSync, constants, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Usage } from "./errors.js";

/** The package's templates folder. src/ and dist/ both sit one folder below it. */
const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));

/** The files init writes, as paths from the project folder, each from its template. */
const FILES: Array<[template: string, path: string]> = [
  ["workflows/ticket.yaml", ".sous/workflows/ticket.yaml"],
  ["workflows/wrap-up.yaml", ".sous/workflows/wrap-up.yaml"],
  ["agents/planner.md", ".sous/agents/planner.md"],
  ["agents/implementer.md", ".sous/agents/implementer.md"],
  ["agents/reviewer.md", ".sous/agents/reviewer.md"],
  ["scripts/tests.sh", ".sous/scripts/tests.sh"],
];

/** Writes each file of the example that the project does not have yet, and gives those it wrote. */
export function initProject(project: string): InitResult {
  if (!existsSync(project) || !statSync(project).isDirectory()) throw new Usage(`${project} is not a folder.`);
  const files: string[] = [];
  for (const [template, path] of FILES) {
    const file = join(project, path);
    if (existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    try {
      // COPYFILE_EXCL keeps a file written meanwhile, and the copy keeps the script's mode.
      copyFileSync(join(TEMPLATES, template), file, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    files.push(path);
  }
  return { files };
}
