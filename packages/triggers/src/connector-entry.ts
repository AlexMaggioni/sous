// Where a connector comes from, design 6.2: the entry of a local connector folder, or of an npm
// package that `sous trigger on` installed under the home (install.ts).

import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { homeFiles } from "./home.js";

/** The entry's absolute path, or why the setting names no connector, as a plain sentence. */
export type ConnectorEntry = { entry: string } | { problem: string };

/**
 * Turns a trigger's `connector` setting, the project folder and the sous home into the absolute
 * path of the connector's entry. `trigger` is the trigger's name, for the sentence of a connector
 * that is not installed. The rules:
 *
 * - A setting that starts with `./`, `../` or `/` names a folder, relative to the project folder.
 *   It must exist and be a folder, hold a package.json that is a JSON object, whose
 *   `sousConnector` field is text that names a file, relative to the folder. Each failure is a
 *   problem that names the setting: the folder does not exist, is not a folder, has no
 *   package.json, a package.json that is not JSON, no `sousConnector` field, or no file at the
 *   entry.
 * - `name@1.2.3`, or `@scope/name@1.2.3`, is an npm package at an exact version, installed in
 *   `homeFiles(home).connector(name, version)`, with the package in its `node_modules`. The
 *   package's package.json gives the entry as a folder's does. A folder that is not there is a
 *   problem that says the connector is not installed and to run `sous trigger on <trigger>` again,
 *   with the trigger's name when the caller gives it.
 * - `name@` with nothing after the @ is a problem that asks for an exact version.
 * - `name@` with a range, such as `^1.2.0`, `~1.2`, `1.x` or `latest`, is refused with the reason
 *   of 6.2: a committed trigger must run the same code on every machine.
 * - Anything else is a problem that shows both forms.
 */
export function connectorEntry(setting: string, projectFolder: string, home: string, trigger?: string): ConnectorEntry {
  if (/^(\.{1,2})?\//.test(setting)) return localEntry(setting, resolve(projectFolder, setting));
  const at = setting.lastIndexOf("@");
  const name = at > 0 ? setting.slice(0, at) : "";
  if (name && NPM_NAME.test(name)) {
    const version = setting.slice(at + 1);
    if (!version) return { problem: `The connector "${setting}" names no version after the @. Give an exact version, such as ${name}@1.2.3.` };
    if (EXACT_VERSION.test(version)) return npmEntry(setting, homeFiles(home).connector(name, version), name, trigger);
    return {
      problem: `The connector "${setting}" gives a range of versions. Give an exact version, such as ${name}@1.2.3, since a committed trigger must run the same code on every machine.`,
    };
  }
  return { problem: `The connector "${setting}" is neither a local folder, such as ./connectors/example, nor an npm package at an exact version, such as example@1.2.3.` };
}

/** The npm package and exact version a setting names, or undefined when it names none. */
export function npmPackage(setting: string): { name: string; version: string } | undefined {
  const at = setting.lastIndexOf("@");
  const name = setting.slice(0, Math.max(at, 0));
  const version = setting.slice(at + 1);
  return at > 0 && NPM_NAME.test(name) && EXACT_VERSION.test(version) ? { name, version } : undefined;
}

/** The entry of an installed npm connector, or why there is none. */
function npmEntry(setting: string, folder: string, name: string, trigger: string | undefined): ConnectorEntry {
  if (kindOf(folder) !== "folder") {
    const again = trigger ? `sous trigger on ${trigger}` : "sous trigger on with the trigger's name";
    return { problem: `The connector "${setting}" is not installed on this machine. Run ${again} in the project folder again to install it.` };
  }
  return manifestEntry(join(folder, "node_modules", name), `connector package ${setting}`);
}

/** An npm package name, with its scope when it has one. */
const NPM_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;

/** An exact version, such as 1.2.3 or 1.2.3-rc.1. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** The entry of a local connector folder, or the first problem with it. */
function localEntry(setting: string, folder: string): ConnectorEntry {
  const kind = kindOf(folder);
  if (kind === "none") return { problem: `The connector folder ${setting} does not exist. sous looked for it at ${folder}.` };
  if (kind !== "folder") return { problem: `The connector ${setting} is not a folder. Name the folder that holds its package.json.` };
  return manifestEntry(folder, `connector folder ${setting}`);
}

/** The entry that the package.json in `folder` names, or the first problem with it. `what` names the connector in each sentence. */
function manifestEntry(folder: string, what: string): ConnectorEntry {
  const manifest = resolve(folder, "package.json");
  if (kindOf(manifest) !== "file") return { problem: `The ${what} has no package.json.` };
  let read: unknown;
  try {
    read = JSON.parse(readFileSync(manifest, "utf8"));
  } catch (error) {
    return { problem: `The package.json of the ${what} is not JSON: ${(error as Error).message}` };
  }
  const field = typeof read === "object" && read !== null ? (read as { sousConnector?: unknown }).sousConnector : undefined;
  if (typeof field !== "string" || !field) {
    return { problem: `The package.json of the ${what} has no sousConnector field, which names the connector's entry file.` };
  }
  const entry = resolve(folder, field);
  if (kindOf(entry) !== "file") return { problem: `The ${what} names ${field} in its sousConnector field, but there is no file at that entry.` };
  return { entry };
}

/** Whether a path is a file, a folder, something else, or nothing. */
function kindOf(path: string): "file" | "folder" | "other" | "none" {
  try {
    const stat = statSync(path);
    return stat.isFile() ? "file" : stat.isDirectory() ? "folder" : "other";
  } catch {
    return "none";
  }
}
