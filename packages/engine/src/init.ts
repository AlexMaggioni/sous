// sous init (design 11.1): writes the example of design 3.1 in a project, the workflows ticket and
// wrap-up, the agents planner, implementer and reviewer, and the test script. It never overwrites
// a file. The files ship in the engine package's templates folder. Each script it writes gets mode
// 755, since a packed install can lose the template's mode (decision 126).

import type { InitResult } from "@sous-run/sdk";
import { chmodSync, copyFileSync, constants, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Usage } from "./errors.js";

/** The package's templates folder. src/ and dist/ both sit one folder below it. */
const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));

/** The folder of the scripts init writes, from the project folder. */
const SCRIPTS = ".sous/scripts/";

/** The files init writes, as paths from the project folder, each from its template. */
const FILES: Array<[template: string, path: string]> = [
  ["workflows/ticket.yaml", ".sous/workflows/ticket.yaml"],
  ["workflows/wrap-up.yaml", ".sous/workflows/wrap-up.yaml"],
  ["agents/planner.md", ".sous/agents/planner.md"],
  ["agents/implementer.md", ".sous/agents/implementer.md"],
  ["agents/reviewer.md", ".sous/agents/reviewer.md"],
  ["scripts/tests.sh", `${SCRIPTS}tests.sh`],
];

/** Writes each file of the example that the project does not have yet, from the templates folder, and gives those it wrote. */
export function initProject(project: string, templates: string = TEMPLATES): InitResult {
  if (!existsSync(project) || !statSync(project).isDirectory()) throw new Usage(`${project} is not a folder.`);
  const files: string[] = [];
  for (const [template, path] of FILES) {
    const file = join(project, path);
    if (existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    try {
      // COPYFILE_EXCL keeps a file written meanwhile.
      copyFileSync(join(templates, template), file, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    // The copy keeps the template's mode, and a packed install gives the template 644.
    if (path.startsWith(SCRIPTS)) chmodSync(file, 0o755);
    files.push(path);
  }
  return { files };
}
