// The endpoint when the worker's thread stalls, as it does on a loaded machine: a program that
// sends its next call on the connection of its last one, while the thread is stalled past node's
// keep-alive timeout, still gets its answer. The program here is node's fetch in a thread of its
// own, which keeps a connection open between calls as Claude Code and Codex do.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Worker } from "node:worker_threads";
import type { CallReply } from "../../src/protocol/calls.js";
import { openEndpoint } from "../../src/protocol/endpoint.js";

/** Node's http server closes a connection this long after its last answer, when no other request came. */
const KEEP_ALIVE_MS = 5000;

/**
 * The program: one tools/call, then a "next" message from the test, then a second tools/call. It
 * posts back each call's answer, or the code of the error fetch threw.
 */
const PROGRAM = `
const { parentPort, workerData } = require("node:worker_threads");
const { url, token } = workerData;
let ids = 0;
async function call() {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++ids, method: "tools/call", params: { name: "report", arguments: { status: "working" } } }),
    });
    return { status: res.status, body: await res.json() };
  } catch (error) {
    return { error: error?.cause?.code ?? String(error) };
  }
}
(async () => {
  parentPort.postMessage(await call());
  await new Promise((resolve) => parentPort.once("message", resolve));
  parentPort.postMessage(await call());
})();
`;

/** Holds the thread, as a slow synchronous step of the worker does. */
function stallUntil(end: number): void {
  while (Date.now() < end) {
    // The thread does nothing else until end.
  }
}

describe("the endpoint on a stalled thread", () => {
  it("answers a call sent while the thread stalls past the keep-alive timeout", async () => {
    const endpoint = await openEndpoint();
    let calls = 0;
    let program: Worker | undefined;
    const reply: CallReply = { accepted: true, text: "Recorded." };
    try {
      const session = endpoint.session(
        { scope: "run-1", key: "agent", label: "writer" },
        {
          tools: [],
          reach: [],
          onCall: () => {
            calls += 1;
            if (calls === 1) {
              const answeredAt = Date.now();
              // Once the answer is out, the thread stalls in an I/O callback's wake, the way a
              // worker's slow step does, past the keep-alive timeout. The program sends its next
              // call during the stall.
              setTimeout(
                () =>
                  setImmediate(() => {
                    program?.postMessage("next");
                    stallUntil(answeredAt + KEEP_ALIVE_MS + 1500);
                  }),
                100,
              );
            }
            return reply;
          },
        },
      );
      program = new Worker(PROGRAM, { eval: true, workerData: { url: session.url, token: session.token } });
      const answers: unknown[] = [];
      await new Promise<void>((resolve, reject) => {
        program!.on("error", reject);
        program!.on("message", (answer) => {
          answers.push(answer);
          if (answers.length === 2) resolve();
        });
      });
      const answered = { status: 200, body: { jsonrpc: "2.0", result: { content: [{ type: "text", text: "Recorded." }] } } };
      assert.deepEqual(answers, [
        { ...answered, body: { ...answered.body, id: 1 } },
        { ...answered, body: { ...answered.body, id: 2 } },
      ]);
      assert.equal(calls, 2);
    } finally {
      await program?.terminate();
      await endpoint.close();
    }
  });
});
