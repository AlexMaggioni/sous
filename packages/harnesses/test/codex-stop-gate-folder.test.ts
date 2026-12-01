// The folder of gates is a name in the temp folder that anyone who can write there could have made
// first. A Codex step's gate uses it only when it is a real folder of this user's, and sweeps
// nothing else: a symlink there must not lead the sweep into the folder it points to, and a file
// there must not stop the step. A folder of this user's that others can write into is closed to
// them. Each case runs one step on the fake codex with TMPDIR set to a scratch folder, never the
// real temp folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";
import { codexCase as subagentCase, protocol, sousServer, STOP } from "./helpers/codex-subagents.js";

const ROOT = caseRoot("codex-stop-gate-folder");
const NAME = `sous-gates-${process.getuid?.() ?? "user"}`;

/** The id of a process that has exited, so it names no running process. */
const deadPid = () => spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;

/** Runs one step whose hook refuses its unreported stop once, with TMPDIR set to `temp`, and
 *  returns the gate paths the hook got. */
async function stepIn(temp: string): Promise<string[]> {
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
    return c.gates(done.sessionId);
  } finally {
    await harness.release();
    await server.close();
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
}

describe("the folder of gates", () => {
  test("a symlink at its name leads the sweep nowhere", async () => {
    const temp = mkdtempSync(join(ROOT, "temp-"));
    const elsewhere = mkdtempSync(join(ROOT, "elsewhere-"));
    const notes = join(elsewhere, `${deadPid()}-notes.txt`);
    const project = join(elsewhere, `${deadPid()}-project`);
    writeFileSync(notes, "notes\n");
    mkdirSync(project);
    writeFileSync(join(project, "main.c"), "int main(void) { return 0; }\n");
    symlinkSync(elsewhere, join(temp, NAME));
    const gates = await stepIn(temp);
    assert.equal(readFileSync(notes, "utf8"), "notes\n");
    assert.ok(existsSync(join(project, "main.c")), "the folder the link points to keeps its entries");
    assert.equal(gates.length, 2, "the thread's two Stop hook runs each got the gate");
    for (const gate of gates) {
      for (const linked of [join(temp, NAME), elsewhere, realpathSync(elsewhere)]) assert.ok(!gate.startsWith(linked + sep), `the gate ${gate} is not in the linked folder`);
    }
  });

  test("a folder of this user's that others can write into is closed to them", async () => {
    const temp = mkdtempSync(join(ROOT, "temp-"));
    const gatesFolder = join(temp, NAME);
    mkdirSync(gatesFolder);
    chmodSync(gatesFolder, 0o777);
    const gates = await stepIn(temp);
    assert.equal(statSync(gatesFolder).mode & 0o777, 0o700);
    assert.ok(gates.length > 0 && gates.every((gate) => dirname(dirname(gate)) === gatesFolder), `the gates are in the folder of gates: ${gates.join(", ")}`);
  });

  test("a file at its name does not stop the step", async () => {
    const temp = mkdtempSync(join(ROOT, "temp-"));
    writeFileSync(join(temp, NAME), "not a folder\n");
    const gates = await stepIn(temp);
    assert.equal(readFileSync(join(temp, NAME), "utf8"), "not a folder\n");
    assert.equal(gates.length, 2, "the thread's two Stop hook runs each got the gate");
  });
});
