// A step that floods the requests folder gets four commands at once from its worker. The rest
// wait their turn, in the order the worker took them.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { serveRequests, type CliResult, type RunCli } from "../../src/runs/requests.js";
import { RUN, answerOf, sha256, sleep, tokenOf, until, writeRequest } from "../helpers/requests.js";
import { setup } from "./fixture.js";

describe("how many commands a worker runs at once", () => {
  it("runs four at once, and the next in the order taken as each ends", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const started: string[] = [];
    const ends = new Map<string, (result: CliResult) => void>();
    const runCli: RunCli = (call) =>
      new Promise((done) => {
        started.push(call.argv[2]!);
        ends.set(call.argv[2]!, done);
      });
    const ids = ["r1", "r2", "r3", "r4", "r5", "r6"];
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {}, pollMs: 20 });
    try {
      for (const id of ids) {
        writeRequest(paths, token, id, { argv: ["tell", RUN, id], cwd: projectDir });
        // Each is taken before the next is written, so the order taken is the order written.
        await sleep(80);
      }
      await sleep(200);
      assert.deepEqual(started, ["r1", "r2", "r3", "r4"]);
      ends.get("r2")!({ stdout: "", stderr: "", exit: 0 });
      await until(() => started.length === 5);
      assert.deepEqual(started, ["r1", "r2", "r3", "r4", "r5"]);
      for (const id of ["r1", "r3"]) ends.get(id)!({ stdout: "", stderr: "", exit: 0 });
      await until(() => started.length === 6);
      for (const id of ["r4", "r5", "r6"]) ends.get(id)!({ stdout: "", stderr: "", exit: 0 });
      for (const id of ids) assert.equal((await answerOf(paths, id)).exit, 0, id);
    } finally {
      for (const end of ends.values()) end({ stdout: "", stderr: "", exit: 0 });
      await served.close();
    }
  });
});
