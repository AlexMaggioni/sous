// Where a connector comes from, design 6.2. This file finds the entry of a local connector folder.
// The npm form, `name@1.2.3`, is ticket 15 of the build.

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/** The entry's absolute path, or why the setting names no connector, as a plain sentence. */
export type ConnectorEntry = { entry: string } | { problem: string };

/**
 * Turns a trigger's `connector` setting and the project folder into the absolute path of the
 * connector's entry. The rules:
 *
 * - A setting that starts with `./`, `../` or `/` names a folder, relative to the project folder.
 *   It must exist and be a folder, hold a package.json that is a JSON object, whose
 *   `sousConnector` field is text that names a file, relative to the folder. Each failure is a
 *   problem that names the setting: the folder does not exist, is not a folder, has no
 *   package.json, a package.json that is not JSON, no `sousConnector` field, or no file at the
 *   entry.
 * - `name@1.2.3`, or `@scope/name@1.2.3`, is an npm package at an exact version. npm connectors
 *   come later, so it is a problem that says so.
 * - `name@` with nothing after the @ is a problem that asks for an exact version.
 * - `name@` with a range, such as `^1.2.0`, `~1.2`, `1.x` or `latest`, is refused with the reason
 *   of 6.2: a committed trigger must run the same code on every machine.
 * - Anything else is a problem that shows both forms.
 */
export function connectorEntry(setting: string, projectFolder: string): ConnectorEntry {
  if (/^(\.{1,2})?\//.test(setting)) return localEntry(setting, resolve(projectFolder, setting));
  const at = setting.lastIndexOf("@");
  const name = at > 0 ? setting.slice(0, at) : "";
  if (name && NPM_NAME.test(name)) {
    const version = setting.slice(at + 1);
    if (!version) return { problem: `The connector "${setting}" names no version after the @. Give an exact version, such as ${name}@1.2.3.` };
    if (EXACT_VERSION.test(version)) {
      return { problem: `The connector "${setting}" is an npm package, and npm connectors come later. Give a local folder for now, such as ./connectors/${name.split("/").at(-1)}.` };
    }
    return {
      problem: `The connector "${setting}" gives a range of versions. Give an exact version, such as ${name}@1.2.3, since a committed trigger must run the same code on every machine.`,
    };
  }
  return { problem: `The connector "${setting}" is neither a local folder, such as ./connectors/example, nor an npm package at an exact version, such as example@1.2.3.` };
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
  const manifest = resolve(folder, "package.json");
  if (kindOf(manifest) !== "file") return { problem: `The connector folder ${setting} has no package.json.` };
  let read: unknown;
  try {
    read = JSON.parse(readFileSync(manifest, "utf8"));
  } catch (error) {
    return { problem: `The package.json of the connector folder ${setting} is not JSON: ${(error as Error).message}` };
  }
  const field = typeof read === "object" && read !== null ? (read as { sousConnector?: unknown }).sousConnector : undefined;
  if (typeof field !== "string" || !field) {
    return { problem: `The package.json of the connector folder ${setting} has no sousConnector field, which names the connector's entry file.` };
  }
  const entry = resolve(folder, field);
  if (kindOf(entry) !== "file") return { problem: `The connector folder ${setting} names ${field} in its sousConnector field, but there is no file at that entry.` };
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
