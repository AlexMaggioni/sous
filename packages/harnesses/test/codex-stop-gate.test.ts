// The stop gate of a Codex step: the file in SOUS_STOP_GATE that names the stop the Stop hook may
// refuse. It lives as long as the step's program, so a kept program's next step uses it too, and
// its folder goes when the program ends, whether release() closes it or its server dies. A folder
// a dead sous process left in the folder of gates goes at the next gate's start. Each case runs the
// adapter on the fake codex in test/fakes. The hook command is the built dist/codex/stop-hook.js,
// so `pnpm build` comes first.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";
import { CHILD, codexCase as subagentCase, protocol, sousServer, STOP } from "./helpers/codex-subagents.js";

const ROOT = caseRoot("codex-stop-gate");
function codexCase(rules: object[]) {
  const c = subagentCase(ROOT, rules);
  return { ...c, harness: createHarness("codex", c.options) };
}

/** The rule that answers the Stop hook's reason by reporting. */
const REPORTS = { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] };

/** The one gate folder the thread's Stop hooks were given. */
function gateDir(c: ReturnType<typeof codexCase>, thread: string): string {
  const gates = [...new Set(c.gates(thread))];
  assert.equal(gates.length, 1, "the thread's hooks got one gate");
  assert.ok(gates[0], "the hooks got a gate");
  return dirname(gates[0]);
}

/** Waits up to five seconds for the folder to go, and says whether it went. */
async function gone(dir: string): Promise<boolean> {
  for (const until = Date.now() + 5000; Date.now() < until; await new Promise((done) => setTimeout(done, 50))) {
    if (!existsSync(dir)) return true;
  }
  return !existsSync(dir);
}

describe("the stop gate of a Codex step", () => {
  test("a kept program's second step refuses its own unreported stop once, and release() removes the gate", async () => {
    const server = await sousServer();
    const c = codexCase([REPORTS, { match: "^Start", answer: "Parent done.", calls: [], subagent: CHILD }, { answer: "Next done.", calls: [] }]);
    try {
      const first = await c.harness.run(c.step({ prompt: "Start a subagent.", hold: true, protocol: protocol(server, { stopHook: STOP }) }));
      const second = await c.harness.run(c.step({ prompt: "Go on.", resume: first.sessionId, hold: true, protocol: protocol(server, { stopHook: STOP }) }));
      assert.equal(second.sessionId, first.sessionId);
      assert.deepEqual(
        c.hooks(first.sessionId).map((hook) => [hook.active, hook.blocked]),
        [
          [false, true],
          [true, false],
          [false, true],
          [true, false],
        ],
      );
      assert.equal(first.refusedStops, 1);
      assert.equal(second.refusedStops, 1);
      assert.equal(c.read().filter((message) => message.method === "thread/start").length, 1);
      const dir = gateDir(c, first.sessionId);
      assert.ok(existsSync(dir), "the kept program keeps its gate");
      await c.harness.release();
      assert.equal(existsSync(dir), false);
    } finally {
      await c.harness.release();
      await server.close();
    }
  });

  test("a kept program's gate goes when its server dies", async () => {
    const server = await sousServer();
    const c = codexCase([REPORTS, { answer: "Done.", calls: [] }]);
    try {
      const first = await c.harness.run(c.step({ prompt: "Fix it.", hold: true, protocol: protocol(server, { stopHook: STOP }) }));
      const dir = gateDir(c, first.sessionId);
      assert.ok(existsSync(dir), "the kept program keeps its gate");
      const pids = c.pids();
      assert.equal(pids.length, 1, "one fake codex server ran");
      process.kill(pids[0]!, "SIGKILL");
      assert.equal(await gone(dir), true);
    } finally {
      await c.harness.release();
      await server.close();
    }
  });

  test("a gate folder whose sous process has died goes when the next gate starts", async () => {
    // A process that has exited, so its id names no running process.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    // Gate folders live in the user's own folder of gates in the temp folder, named by the pid.
    const left = join(tmpdir(), `sous-gates-${process.getuid?.() ?? "user"}`, `${dead.stdout}-left`);
    mkdirSync(left, { recursive: true });
    writeFileSync(join(left, "gate.json"), "{}");
    const server = await sousServer();
    const c = codexCase([REPORTS, { answer: "Done.", calls: [] }]);
    try {
      await c.harness.run(c.step({ prompt: "Fix it.", protocol: protocol(server, { stopHook: STOP }) }));
      assert.equal(existsSync(left), false);
    } finally {
      rmSync(left, { recursive: true, force: true });
      await server.close();
    }
  });
});
