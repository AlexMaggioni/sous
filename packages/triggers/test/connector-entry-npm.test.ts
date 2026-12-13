// The npm branch of connectorEntry (design 6.2): an installed package whose package.json names no
// entry, or an entry with no file, gets the sentence a local folder gets, naming the setting.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { connectorEntry } from "../src/connector-entry.js";
import { tempFolder } from "./helpers/stand-in.js";

/** A home with the package `name` installed at 1.2.3 under the folder `folder`, with the package.json `manifest`. */
function installedHome(folder: string, name: string, manifest: Record<string, unknown>): string {
  const home = tempFolder();
  const dir = join(home, "connectors", folder, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.2.3", ...manifest }));
  return home;
}

/** The problem of a setting, which must be one. */
function problemOf(setting: string, home: string): string {
  const found = connectorEntry(setting, tempFolder(), home, "ticket");
  assert.ok("problem" in found, `expected a problem for ${setting}, got ${JSON.stringify(found)}`);
  return found.problem;
}

test("an installed package with no sousConnector field says so", () => {
  for (const [setting, folder, name] of [
    ["example@1.2.3", "example@1.2.3", "example"],
    ["@acme/example@1.2.3", "@acme+example@1.2.3", "@acme/example"],
  ] as const) {
    const problem = problemOf(setting, installedHome(folder, name, {}));
    assert.ok(problem.includes(setting), problem);
    assert.match(problem, /no sousConnector field/);
  }
});

test("an installed package whose sousConnector names no file names the entry", () => {
  const problem = problemOf("example@1.2.3", installedHome("example@1.2.3", "example", { sousConnector: "dist/gone.js" }));
  assert.ok(problem.includes("example@1.2.3"), problem);
  assert.match(problem, /dist\/gone\.js/);
  assert.match(problem, /no file/);
});

test("an installed package with its entry gives the entry's absolute path", () => {
  const home = installedHome("example@1.2.3", "example", { sousConnector: "main.mjs" });
  const entry = join(home, "connectors", "example@1.2.3", "node_modules", "example", "main.mjs");
  writeFileSync(entry, "");
  assert.deepEqual(connectorEntry("example@1.2.3", tempFolder(), home), { entry });
});
