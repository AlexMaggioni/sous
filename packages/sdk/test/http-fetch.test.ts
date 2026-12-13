// The fetch of @sous-run/sdk/node, on node:http with a time limit of its own, and the clients
// connect gives, which use it. The global fetch of Node.js gives up when an answer's headers take
// more than 5 minutes, and a call such as check-connector can take longer.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Fetch } from "../src/index.js";
import * as node from "../src/node.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const VERSION = (JSON.parse(readFileSync(resolve(HELPERS, "../../package.json"), "utf8")) as { version: string }).version;
const httpFetch = (node as unknown as { httpFetch?: Fetch }).httpFetch;

/** A server that answers each request after `delay` ms with what it got, and the requests it got. */
async function echo(delay: number) {
  const got: Array<{ method: string; url: string; headers: IncomingMessage["headers"]; body: string }> = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      got.push({ method: request.method!, url: request.url!, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      setTimeout(() => response.writeHead(201, { "content-type": "application/json", "x-one": "1" }).end('{"said":"héllo"}'), delay);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got, close: () => new Promise<void>((done) => server.close(() => done())) };
}

test("httpFetch sends the method, headers and body, and reads the status, headers and body", async () => {
  assert.equal(typeof httpFetch, "function", "@sous-run/sdk/node exports httpFetch");
  const server = await echo(300);
  try {
    const answer = await httpFetch!(`${server.url}/api/v1/x?a=1`, { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: '{"path":"/é"}', limit: 5_000 });
    assert.equal(answer.status, 201);
    assert.equal(answer.ok, true);
    assert.equal(answer.headers.get("X-One"), "1");
    assert.equal(answer.headers.get("x-none"), null);
    assert.equal(await answer.text(), '{"said":"héllo"}');
    assert.equal(Buffer.from(await answer.arrayBuffer()).toString("utf8"), '{"said":"héllo"}');
    const [request] = server.got;
    assert.deepEqual([request.method, request.url, request.body], ["POST", "/api/v1/x?a=1", '{"path":"/é"}']);
    assert.equal(request.headers.authorization, "Bearer t");
  } finally {
    await server.close();
  }
});

test("a connection the server refuses is an error of httpFetch", async () => {
  const server = await echo(0);
  await server.close();
  await assert.rejects(httpFetch!(`${server.url}/api/v1/health`, { method: "GET", headers: {} }));
});

test("the client connect gives calls through httpFetch, not the global fetch", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sous-http-fetch-"));
  const sous = await node.connect({ home, command: [process.execPath, join(HELPERS, "fake-server.mjs"), VERSION, "0"] });
  const pid = JSON.parse(readFileSync(join(home, "server.json"), "utf8")).pid as number;
  t.after(() => process.kill(pid, "SIGTERM"));
  t.mock.method(globalThis, "fetch", () => Promise.reject(new Error("The global fetch was called.")));
  assert.equal((await sous.health()).version, VERSION);
});
