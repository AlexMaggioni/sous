// runs.wait on a queued run (triggers design 8.6): a run that waits for a slot has not begun, so
// the wait reads it again until it begins and ends, as `sous wait` needs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient, type FetchResponse } from "../src/index.js";

const answer = (body: unknown): FetchResponse => ({
  status: 200,
  ok: true,
  headers: { get: () => "application/json" },
  text: async () => JSON.stringify(body),
  arrayBuffer: async () => new ArrayBuffer(0),
});

test("runs.wait reads a queued run again until it begins and ends", async () => {
  const views = [{ status: "queued", waits: [] }, { status: "queued", waits: [] }, { status: "running", waits: [] }, { status: "done", waits: [] }];
  let reads = 0;
  const client = createClient({ url: "http://sous.test", token: "t", fetch: async () => answer(views[reads++]) });
  const run = await client.runs.wait("r1", { every: 1 });
  assert.equal(run.status, "done");
  assert.equal(reads, 4);

  const queued = createClient({ url: "http://sous.test", token: "t", fetch: async () => answer({ status: "queued", waits: [] }) });
  await assert.rejects(queued.runs.wait("r2", { every: 5, timeout: 20 }), { message: "Run r2 still runs after 20 ms." });
});
