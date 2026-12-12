// The dev command runs the engine from a terminal until the server and the CLI exist (design 14).
// It finds a command in the tables of dev/files.ts and dev/runs.ts and runs it. A wrong call
// prints "sous: <message>" and exits 2.

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { files } from "../src/dev/files.js";
import { runs } from "../src/dev/runs.js";
import { server } from "../src/dev/server.js";
import { joined } from "../src/errors.js";
import { homePaths, VERSION } from "../src/home.js";
import { dev } from "./helpers/dev.js";

/** The commands, as a wrong call lists them. Tickets 2, 3 and 6 fill the tables, so the list comes from them. */
const COMMANDS = joined(Object.keys({ ...files, ...runs, ...server }).sort());

function newDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-dev-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("home prints the home's paths as JSON", (t) => {
  const home = newDir(t);
  const ran = dev(["home"], { home });
  assert.deepEqual([ran.code, ran.err], [0, ""]);
  assert.deepEqual(JSON.parse(ran.out), homePaths(home));
});

test("a relative SOUS_HOME is made absolute before the command runs", (t) => {
  const dir = newDir(t);
  const ran = dev(["home"], { home: "relative-home", cwd: dir });
  assert.equal(ran.code, 0, ran.err);
  assert.equal((JSON.parse(ran.out) as { home: string }).home, join(realpathSync(dir), "relative-home"));
});

test("version prints the engine's version", (t) => {
  const ran = dev(["version"], { home: newDir(t) });
  assert.deepEqual([ran.code, ran.out, ran.err], [0, `${VERSION}\n`, ""]);
});

test("a call with no command exits 2 and names the commands", (t) => {
  const ran = dev([], { home: newDir(t) });
  assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: Name a command. The commands are ${COMMANDS}.\n`]);
});

test("an unknown command exits 2 and names the commands", (t) => {
  for (const name of ["nope", "constructor"]) {
    const ran = dev([name], { home: newDir(t) });
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: Unknown command ${name}. The commands are ${COMMANDS}.\n`]);
  }
});

test("home and version take no arguments", (t) => {
  for (const name of ["home", "version"]) {
    const ran = dev([name, "extra"], { home: newDir(t) });
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${name} takes no arguments.\n`]);
  }
});

test("joined puts a list in words, with commas and a last and", () => {
  assert.equal(joined([]), "");
  assert.equal(joined(["a"]), "a");
  assert.equal(joined(["a", "b"]), "a and b");
  assert.equal(joined(["a", "b", "c"]), "a, b and c");
});

test("no command is in both tables, so neither hides the other's", () => {
  assert.deepEqual(Object.keys(files).filter((name) => Object.hasOwn(runs, name)), []);
});
