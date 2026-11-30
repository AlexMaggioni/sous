// The sweep of the folder of gates removes only entries this user owns. While the folder was open
// to others, another user could have put a <dead pid>- folder in it, and a recursive removal of
// theirs could be led through a subfolder they swap for a symlink. Making an entry another user
// owns takes a second user, so this test makes lstat report another owner for one entry. It runs
// one step on the fake codex with TMPDIR set to a scratch folder, never the real temp folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";
import { codexCase as subagentCase, protocol, sousServer, STOP } from "./helpers/codex-subagents.js";

const ROOT = caseRoot("codex-stop-gate-owner");
const UID = process.getuid?.();

/** The id of a process that has exited, so it names no running process. */
const deadPid = () => spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;

// The module object node:fs exports, whose lstatSync the types declare read-only.
const fs = createRequire(import.meta.url)("node:fs") as { lstatSync: typeof import("node:fs").lstatSync };
const realLstat = fs.lstatSync;
/** The paths lstat reports as another user's. */
const foreign = new Set<string>();
fs.lstatSync = ((path: import("node:fs").PathLike, ...rest: unknown[]) => {
  const found = (realLstat as (...args: unknown[]) => import("node:fs").Stats | undefined)(path, ...rest);
  if (found && foreign.has(resolve(String(path)))) found.uid = (UID ?? 0) + 1;
  return found;
}) as typeof fs.lstatSync;
syncBuiltinESMExports();
after(() => {
  fs.lstatSync = realLstat;
  syncBuiltinESMExports();
});

describe("the sweep of the folder of gates", { skip: UID === undefined ? "no user ids on this system" : false }, () => {
  test("passes over a dead process's entry that another user owns", async () => {
    const temp = mkdtempSync(join(ROOT, "temp-"));
    const gatesFolder = join(temp, `sous-gates-${UID}`);
    mkdirSync(gatesFolder, { mode: 0o700 });
    const theirs = join(gatesFolder, `${deadPid()}-theirs`);
    const mine = join(gatesFolder, `${deadPid()}-mine`);
    for (const dir of [theirs, mine]) {
      mkdirSync(dir);
      writeFileSync(join(dir, "gate.json"), "{}");
    }
    foreign.add(resolve(theirs));
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = temp;
    const server = await sousServer();
    const c = subagentCase(ROOT, [
      { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] },
      { answer: "Done.", calls: [] },
    ]);
    const harness = createHarness("codex", c.options);
    try {
      const done = await harness.run(c.step({ prompt: "Fix it.", protocol: protocol(server, { stopHook: STOP }) }));
      assert.equal(done.refusedStops, 1, "the gate let the hook refuse the unreported stop once");
      assert.equal(existsSync(mine), false, "the sweep ran and removed this user's dead entry");
      assert.ok(existsSync(join(theirs, "gate.json")), "the other user's entry stays");
    } finally {
      foreign.clear();
      await harness.release();
      await server.close();
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  });
});
