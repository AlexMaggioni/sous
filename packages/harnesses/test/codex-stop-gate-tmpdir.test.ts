// A Codex step's stop gate never lists the system's temp folder. Each new Codex program gets a gate,
// and the gate's start removes the folders that dead sous processes left. It used to find them by
// listing the whole temp folder, on the thread that runs every step of the run. A temp folder
// holds whatever every program on the machine left there, with no bound: on the machine where
// scenario s09 failed it held 956,849 entries, each listing took 2.1 to 3.1 seconds, and an epic
// of three Codex tickets spent 16 of its first 19 seconds in them, with nothing else moving.
// The gate folders now live in a folder of their own, and the gate lists only that.

import assert from "node:assert/strict";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { after, describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";
import { codexCase as subagentCase, protocol, sousServer, STOP } from "./helpers/codex-subagents.js";

const fs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");
const realReaddir = fs.readdirSync;
/** The folders this process listed, while `listed` is set. */
let listed: string[] | undefined;
fs.readdirSync = ((path: import("node:fs").PathLike, ...rest: unknown[]) => {
  listed?.push(resolve(String(path)));
  return (realReaddir as (...args: unknown[]) => unknown)(path, ...rest);
}) as typeof fs.readdirSync;
syncBuiltinESMExports();
after(() => {
  fs.readdirSync = realReaddir;
  syncBuiltinESMExports();
});

const ROOT = caseRoot("codex-stop-gate-tmpdir");

describe("the stop gate of a Codex step", () => {
  test("starts without listing the system's temp folder", async () => {
    const server = await sousServer();
    const c = subagentCase(ROOT, [
      { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] },
      { answer: "Done.", calls: [] },
    ]);
    const harness = createHarness("codex", c.options);
    listed = [];
    try {
      const done = await harness.run(c.step({ prompt: "Fix it.", protocol: protocol(server, { stopHook: STOP }) }));
      // The gate was in use: the hook refused the unreported stop once, as the gate let it.
      assert.equal(done.refusedStops, 1);
      assert.equal(c.gates(done.sessionId).length, 2, "the thread's two Stop hook runs each got the gate");
      assert.deepEqual(
        listed.filter((path) => path === resolve(tmpdir())),
        [],
        "no listing of the temp folder itself",
      );
    } finally {
      listed = undefined;
      await harness.release();
      await server.close();
    }
  });
});
