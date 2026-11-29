// A `sous join` that asked before the worker listened: the worker hands no join before its
// endpoint opens, so the hold it hands over names the address it serves the person's program on,
// and a report from that program reaches the worker's endpoint.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { createRun } from "../../src/runs/launch.js";
import { readActivity, requestJoin } from "../../src/runs/records.js";
import { readHolder, releaseHold } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { WORDS } from "../../src/protocol/words.js";
import { PERSON } from "../../src/testing.js";
import { deferred, waitUntil } from "../helpers/async.js";
import { ADDRESS, call, JOINER, ONE_TURN } from "../helpers/joined.js";
import { quiet, setup } from "./fixture.js";

describe("a join asked before the worker started", () => {
  it("is handed once the endpoint is open: the hold names the worker's address, and a report from the program reaches the worker", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const token = joinToken();
    // The sous join asked while the worker started up, so its signal came before the worker listened.
    // It names the run's one agent turn, call 0, which the runner below never opens a session for.
    const session = { scope: record.runId, key: "impl", label: "impl" };
    requestJoin(paths, record.runId, { sessionId: "s-waits", pid: JOINER, token, session, turn: 0 });
    // The step's turn runs until the test lets it end, so the worker and its endpoint stay up.
    const going = deferred();
    let ran = false;
    const worker = runWorker(record.runId, "start", { paths, inner: { run: async () => ((ran = true), await going.promise, "built") }, pollMs: 20, log: quiet, handleSignals: true });
    const file = holdFile(paths, record.runId, "s-waits");
    try {
      await waitUntil(() => readHolder(file)?.pid === JOINER, "the waiting sous join never got its session");
      const url = readHolder(file)?.url ?? "";
      assert.match(url, ADDRESS, "the hold names the address the worker serves the session on");
      // The worker checks the report against the turn the person stepped into, once that turn runs.
      await waitUntil(() => ran, "the step's turn never started");
      const reply = await call(url, token, "report", { status: "working", message: "On it." });
      assert.deepEqual(reply, { text: WORDS.reported, isError: false });
      const lines = readActivity(paths, record.runId).filter((line) => line.tool === "mcp__sous__report");
      assert.deepEqual(
        lines.map((line) => [line.scope, line.callIndex, line.label, line.kind, line.text]),
        [
          [record.runId, 0, "impl", "tool", JSON.stringify({ status: "working", message: "On it." })],
          [record.runId, 0, "impl", "tool-result", WORDS.reported],
        ],
        "the worker's endpoint took the report, on the turn the person stepped into",
      );
    } finally {
      releaseHold(file, JOINER);
      going.resolve();
      await worker;
    }
  });
});
