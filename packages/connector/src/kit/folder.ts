// Reads a connector folder for the kit: its package.json, the entry its sousConnector field
// names, and the case files of its recordings.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** The connector's entry as an absolute path, or the sentence that says why there is none. */
export type Folder = { entry: string } | { failure: string };

/** The case files, by name in order, or the sentence that says why there are none. */
export type Recordings = { files: { file: string; text: string }[] } | { failure: string };

const isDirectory = (path: string) => existsSync(path) && statSync(path).isDirectory();

/** Reads the folder's package.json and finds the file its sousConnector field names. */
export function readFolder(folder: string): Folder {
  if (!isDirectory(folder)) return { failure: `The folder ${folder} does not exist.` };
  const manifest = join(folder, "package.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifest, "utf8"));
  } catch (error) {
    const why = existsSync(manifest) ? `is not JSON: ${error instanceof Error ? error.message : String(error)}` : "does not exist";
    return { failure: `The package.json of ${folder} ${why}.` };
  }
  const named = typeof parsed === "object" && parsed !== null ? (parsed as { sousConnector?: unknown }).sousConnector : undefined;
  if (typeof named !== "string" || !named) {
    return { failure: `The package.json of ${folder} has no sousConnector field that names the program's entry.` };
  }
  const entry = resolve(folder, named);
  if (!existsSync(entry) || !statSync(entry).isFile()) return { failure: `The entry ${named}, which sousConnector names, is not a file in ${folder}.` };
  return { entry };
}

/** Reads each .json file of the recordings folder, in the order of their names. A folder named .json is not a case. */
export function readRecordings(folder: string): Recordings {
  if (!isDirectory(folder)) return { failure: `The recordings folder ${folder} does not exist.` };
  const names = readdirSync(folder)
    .filter((name) => name.endsWith(".json") && statSync(join(folder, name), { throwIfNoEntry: false })?.isFile())
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { files: names.map((file) => ({ file, text: readFileSync(join(folder, file), "utf8") })) };
}
