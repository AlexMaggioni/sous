// The home is SOUS_HOME, else ~/.sous2 until the switch moves the new engine to ~/.sous (design
// 13). Only home.ts picks it, and only home.ts reads the environment.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ensureHome, homePaths, personEnv, pinHome, userHome, VERSION } from "../src/home.js";

/** Puts the variables back as they were once the test ends. */
function restoreAfter(t: { after(fn: () => void): void }, names: string[]): void {
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });
}

test("the home is SOUS_HOME, else .sous2 in the person's home folder until the switch", (t) => {
  restoreAfter(t, ["SOUS_HOME"]);
  delete process.env.SOUS_HOME;
  assert.equal(homePaths().home, join(process.env.HOME!, ".sous2"));
  process.env.SOUS_HOME = "/elsewhere/home";
  assert.equal(homePaths().home, "/elsewhere/home");
  assert.equal(homePaths("/given").home, "/given", "a home the caller names wins");
});

test("the home holds the config, the runs, the worktrees, the saved workflows and agents, and the server's files", () => {
  assert.deepEqual(homePaths("/h"), {
    home: "/h",
    config: "/h/config.json",
    runs: "/h/runs",
    worktrees: "/h/worktrees",
    workflows: "/h/workflows",
    agents: "/h/agents",
    server: "/h/server.json",
    serverLog: "/h/server.log",
  });
});

test("pinHome makes a relative SOUS_HOME absolute, so a process that starts in another folder finds the same home", (t) => {
  restoreAfter(t, ["SOUS_HOME"]);
  process.env.SOUS_HOME = join("some", "home");
  pinHome();
  assert.equal(process.env.SOUS_HOME, resolve("some", "home"));
  delete process.env.SOUS_HOME;
  pinHome();
  assert.equal(process.env.SOUS_HOME, undefined, "no home is set when none was");
});

test("ensureHome makes the folders of the runs and the worktrees", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-home-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ensureHome(homePaths(join(dir, "home")));
  assert.equal(existsSync(paths.runs), true);
  assert.equal(existsSync(paths.worktrees), true);
});

test("personEnv is this process's environment without the entry mark, SOUS_RUN_ID and SOUS_ENTRY", (t) => {
  restoreAfter(t, ["SOUS_RUN_ID", "SOUS_ENTRY", "SOUS_HOME"]);
  process.env.SOUS_RUN_ID = "20261210-101500-3f9a";
  process.env.SOUS_ENTRY = "implement.2";
  process.env.SOUS_HOME = "/h";
  const env = personEnv();
  assert.equal(env.SOUS_RUN_ID, undefined);
  assert.equal(env.SOUS_ENTRY, undefined);
  assert.equal(env.SOUS_HOME, "/h");
  assert.equal(process.env.SOUS_ENTRY, "implement.2", "this process keeps its own");
});

test("userHome is the HOME the process runs with", (t) => {
  restoreAfter(t, ["HOME"]);
  process.env.HOME = "/person";
  assert.equal(userHome(), "/person");
});

test("VERSION is the engine package's version", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(VERSION, pkg.version);
});
