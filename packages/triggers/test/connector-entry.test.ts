// Where a connector comes from (design 6.2): a local folder's entry, or a problem as a sentence.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { connectorEntry } from "../src/connector-entry.js";
import { tempFolder } from "./helpers/stand-in.js";

/** A project folder with one connector folder per case. */
function project() {
  const root = tempFolder();
  const folder = (name: string, files: Record<string, string>) => {
    mkdirSync(join(root, name), { recursive: true });
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(root, name, file, ".."), { recursive: true });
      writeFileSync(join(root, name, file), text);
    }
  };
  folder("connectors/good", { "package.json": JSON.stringify({ sousConnector: "dist/main.js" }), "dist/main.js": "" });
  folder("connectors/bare", {});
  folder("connectors/broken", { "package.json": "{ not json" });
  folder("connectors/plain", { "package.json": JSON.stringify({ name: "plain" }) });
  folder("connectors/lost", { "package.json": JSON.stringify({ sousConnector: "dist/gone.js" }) });
  writeFileSync(join(root, "connectors/file"), "");
  return root;
}

/** The problem of a setting, which must be one. */
function problemOf(setting: string, root: string): string {
  const found = connectorEntry(setting, root, tempFolder());
  assert.ok("problem" in found, `expected a problem for ${setting}, got ${JSON.stringify(found)}`);
  return found.problem;
}

test("a good folder gives the entry's absolute path", () => {
  const root = project();
  assert.deepEqual(connectorEntry("./connectors/good", root, tempFolder()), { entry: join(root, "connectors/good/dist/main.js") });
  assert.deepEqual(connectorEntry(join(root, "connectors/good"), "/elsewhere", tempFolder()), { entry: join(root, "connectors/good/dist/main.js") });
});

test("a folder that does not exist names the setting", () => {
  const problem = problemOf("./connectors/missing", project());
  assert.match(problem, /\.\/connectors\/missing/);
  assert.match(problem, /does not exist/);
});

test("a file in place of the folder is not a folder", () => {
  const problem = problemOf("./connectors/file", project());
  assert.match(problem, /\.\/connectors\/file/);
  assert.match(problem, /is not a folder/);
});

test("a folder with no package.json says so", () => {
  const problem = problemOf("./connectors/bare", project());
  assert.match(problem, /\.\/connectors\/bare/);
  assert.match(problem, /has no package\.json/);
});

test("a package.json that is not JSON says so", () => {
  const problem = problemOf("./connectors/broken", project());
  assert.match(problem, /\.\/connectors\/broken/);
  assert.match(problem, /is not JSON/);
});

test("a package.json with no sousConnector field says so", () => {
  const problem = problemOf("./connectors/plain", project());
  assert.match(problem, /\.\/connectors\/plain/);
  assert.match(problem, /no sousConnector field/);
});

test("a sousConnector field with no file at the entry names the entry", () => {
  const problem = problemOf("./connectors/lost", project());
  assert.match(problem, /\.\/connectors\/lost/);
  assert.match(problem, /dist\/gone\.js/);
  assert.match(problem, /no file/);
});

test("an npm package at an exact version that the home lacks is not installed", () => {
  for (const setting of ["sous-connector-x@1.2.3", "@acme/connector@1.2.3-rc.1"]) {
    const problem = problemOf(setting, project());
    assert.ok(problem.includes(setting), problem);
    assert.match(problem, /is not installed/);
  }
});

test("a version range is refused, since a committed trigger must run the same code everywhere", () => {
  for (const setting of ["sous-connector-x@^1.2.0", "@acme/connector@~1.2", "x@1.x", "x@latest"]) {
    const problem = problemOf(setting, project());
    assert.ok(problem.includes(setting), problem);
    assert.match(problem, /a committed trigger must run the same code on every machine/);
  }
});

test("a setting of neither form shows both", () => {
  for (const setting of ["stand-in", ""]) {
    const problem = problemOf(setting, project());
    assert.match(problem, /\.\//);
    assert.match(problem, /@1\.2\.3/);
  }
});
