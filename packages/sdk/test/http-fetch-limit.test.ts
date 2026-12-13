// The time limit of httpFetch (triggers design 6.4, choice 44): no call waits forever. A call
// gives up when its answer is not whole by its limit, 300 seconds by default, with a sentence that
// says the server did not answer in time. check-connector gets 60 minutes, for the kit's worst case.

import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createClient, type Fetch, type FetchInit } from "../src/index.js";
import * as node from "../src/node.js";

const httpFetch = (node as unknown as { httpFetch: Fetch }).httpFetch;

/** Each test fails in 10 s at most, so a call that waits forever fails it quickly. */
const QUICK = { timeout: 10_000 };

/** Lets I/O and promises run for a while without timers, which a test may have mocked. */
async function settle(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 10_000 && !done(); turn += 1) await new Promise((next) => setImmediate(next));
}

/** A server that takes each call and never answers it, or sends the headers only with `headersOnly`. */
async function silent(t: TestContext, headersOnly = false) {
  const held: ServerResponse[] = [];
  const server = createServer((request, response) => {
    request.resume();
    held.push(response);
    if (headersOnly) response.writeHead(200, { "content-type": "application/json" }).write("{");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>((done) => {
    server.closeAllConnections();
    server.close(() => done());
  }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("a call to a server that takes it and never answers gives up at its limit, with a sentence", QUICK, async (t) => {
  const url = await silent(t);
  const started = Date.now();
  await assert.rejects(httpFetch(`${url}/api/v1/health?x=1`, { method: "GET", headers: {}, limit: 300 } as FetchInit), {
    message: `The sous server at ${url} did not answer GET /api/v1/health in 0.3 seconds.`,
  });
  assert.ok(Date.now() - started < 5_000, "it gave up at its limit");
});

test("a call whose answer sends its headers and then stops gives up at its limit too", QUICK, async (t) => {
  const url = await silent(t, true);
  await assert.rejects(httpFetch(`${url}/api/v1/triggers/check-connector`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", limit: 300 } as FetchInit), {
    message: `The sous server at ${url} did not answer POST /api/v1/triggers/check-connector in 0.3 seconds.`,
  });
});

test("a limit of one second is said in the singular", QUICK, async (t) => {
  const url = await silent(t);
  await assert.rejects(httpFetch(`${url}/api/v1/health`, { method: "GET", headers: {}, limit: 1_000 } as FetchInit), {
    message: `The sous server at ${url} did not answer GET /api/v1/health in 1 second.`,
  });
});

test("a call with no limit of its own gives up after 300 seconds", QUICK, async (t) => {
  const url = await silent(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let ended: unknown;
  const call = httpFetch(`${url}/api/v1/health`, { method: "GET", headers: {} }).then(
    () => (ended = "answered"),
    (error: Error) => (ended = error.message),
  );
  t.mock.timers.tick(299_999);
  await settle(() => false);
  assert.equal(ended, undefined, "it still waits before 300 seconds");
  t.mock.timers.tick(1);
  await settle(() => ended !== undefined);
  assert.notEqual(ended, undefined, "it gave up at 300 seconds");
  await call;
  assert.equal(ended, `The sous server at ${url} did not answer GET /api/v1/health in 300 seconds.`);
});

test("the client gives check-connector a limit of 60 minutes, and the other calls none of their own", QUICK, async () => {
  const sent: FetchInit[] = [];
  const fetch: Fetch = async (_url, init) => {
    sent.push(init);
    const text = init.method === "POST" ? '{"ok":true,"checks":[],"cases":[],"failures":[]}' : "[]";
    return { status: 200, ok: true, headers: { get: () => "application/json" }, text: async () => text, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const client = createClient({ url: "http://127.0.0.1:4318", token: "tok", fetch });
  await client.triggers.checkConnector({ path: "/c" });
  await client.triggers.log();
  assert.deepEqual(
    sent.map((init) => (init as FetchInit & { limit?: number }).limit),
    [60 * 60_000, undefined],
  );
});
