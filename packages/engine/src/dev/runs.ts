// The dev command's commands for runs: `version` now, and from ticket 3 on `run`, `status`,
// `wait`, `tell`, `approve`, `stop`, `resume`, `discard` and `log` (design 14). dev.ts joins this
// table with the one of files.ts, so the two tickets never edit the same file.

import { VERSION } from "../home.js";
import { noArguments, type Command } from "./command.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { keptEnv } from "../home.js";
import { lockFile } from "../lock.js";
import { listRuns } from "../store.js";
import { entryDir, readMessage } from "../entries.js";
import { entryPart, frameOf, sessionKey } from "../state.js";
import { copyInto, notesPath, removePlace } from "../place.js";
import { discardRun, shownStatus, startRun, startWorker } from "../runs.js";
import { holdEntry, recordOf, releaseHold, resumeRun, stopRun, tellRun } from "../control.js";

/** Prints the engine's version. */
const version: Command = (args) => {
  noArguments("version", args);
  process.stdout.write(`${VERSION}\n`);
  return 0;
};

/** The commands of this file, by name. */
export const runs: Record<string, Command> = { version };
