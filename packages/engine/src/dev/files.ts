// The dev command's commands for files: `home` now, and `check` from ticket 2 (design 14). dev.ts
// joins this table with the one of runs.ts, so the two tickets never edit the same file.

import { homePaths } from "../home.js";
import { noArguments, type Command } from "./command.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { Problem } from "../errors.js";
import { readConfig, userHome } from "../home.js";

/** Prints the home's paths as JSON. */
const home: Command = (args) => {
  noArguments("home", args);
  process.stdout.write(`${JSON.stringify(homePaths(), null, 2)}\n`);
  return 0;
};

/** The commands of this file, by name. */
export const files: Record<string, Command> = { home };
