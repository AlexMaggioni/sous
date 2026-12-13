// Where a connector comes from, design 6.2. This file finds the entry of a local connector folder.
// The npm form, `name@1.2.3`, is ticket 15 of the build.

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
 * - `name@` with a range, such as `^1.2.0`, `~1.2`, `1.x` or `latest`, is refused with the reason
 *   of 6.2: a committed trigger must run the same code on every machine.
 * - Anything else is a problem that shows both forms.
 */
export function connectorEntry(setting: string, projectFolder: string): ConnectorEntry {
  void setting;
  void projectFolder;
  return { problem: "connectorEntry is not built yet." };
}
