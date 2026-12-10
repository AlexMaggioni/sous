// The dev command's commands for runs: `version` now, and from ticket 3 on `run`, `status`,
// `wait`, `tell`, `approve`, `stop`, `resume`, `discard` and `log` (design 14). dev.ts joins this
// table with the one of files.ts, so the two tickets never edit the same file.

import { VERSION } from "../home.js";
import { noArguments, type Command } from "./command.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { ensureHome, keptEnv, personEnv } from "../home.js";
import { alive, lockFile, locked, newRunId } from "../lock.js";
import { createRun, listRuns, readRecord, runPaths, updateRecord } from "../store.js";
import { appendEvents, change, readEvents } from "../events.js";
import { addUsage, appendTranscript, createEntry, entryDir, readEntry, readMessage, updateEntry, writeInput, writeMessage } from "../entries.js";
import { emptyFrame, entryPart, frameOf, OVERSEER, sessionKey, stepOf } from "../state.js";
import { copyInto, createNotes, gitPlace, hasCommit, isFolder, makePlace, notesPath, removePlace } from "../place.js";
import { fillServers, runEnv } from "../env.js";
import { answered, capReason, CONTINUE, CONTINUE_TASK, entryNote, notYet, overseerNote, overseerPrompt, replies, systemLines } from "../words.js";
import { checkHandoff } from "../tools.js";
import { openEndpoint } from "../endpoint.js";

/** Prints the engine's version. */
const version: Command = (args) => {
  noArguments("version", args);
  process.stdout.write(`${VERSION}\n`);
  return 0;
};

/** The commands of this file, by name. */
export const runs: Record<string, Command> = { version };
