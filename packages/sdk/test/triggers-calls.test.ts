// The client's calls of the triggers part (triggers design 10): each sends its method, its path
// under /api/v1/triggers, its query and its body with the token.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient, type Fetch, type FetchInit } from "../src/index.js";

interface Sent extends FetchInit {
  url: string;
}

test("each trigger call sends its method, path, query and body with the token", async () => {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, ...init });
    return { status: 200, ok: true, headers: { get: () => "application/json" }, text: async () => "{}", arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const client = createClient({ url: "http://127.0.0.1:4318", token: "tok", fetch });
  await client.triggers.list({ project: "/p q" });
  await client.triggers.on({ project: "/p", names: ["nightly"] });
  await client.triggers.off({ project: "/p", all: true });
  await client.triggers.test({ project: "/p", name: "nightly" });
  await client.triggers.fire({ project: "/p", name: "hook", delivery: "d-1" });
  await client.triggers.log({ project: "/p", trigger: "nightly", limit: 5 });
  await client.triggers.log();
  const shapes = sent.map((call) => [call.method, call.url.replace("http://127.0.0.1:4318", ""), call.body === undefined ? undefined : JSON.parse(call.body)]);
  assert.deepEqual(shapes, [
    ["GET", "/api/v1/triggers?project=%2Fp%20q", undefined],
    ["POST", "/api/v1/triggers/on", { project: "/p", names: ["nightly"] }],
    ["POST", "/api/v1/triggers/off", { project: "/p", all: true }],
    ["POST", "/api/v1/triggers/test", { project: "/p", name: "nightly" }],
    ["POST", "/api/v1/triggers/fire", { project: "/p", name: "hook", delivery: "d-1" }],
    ["GET", "/api/v1/triggers/log?project=%2Fp&trigger=nightly&limit=5", undefined],
    ["GET", "/api/v1/triggers/log", undefined],
  ]);
  for (const call of sent) assert.equal(call.headers.authorization, "Bearer tok");
});

test("checkConnector posts the folder to /triggers/check-connector and gives the report", async () => {
  const sent: Sent[] = [];
  const report = { ok: true, checks: [], cases: [], failures: [] };
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, ...init });
    return { status: 200, ok: true, headers: { get: () => "application/json" }, text: async () => JSON.stringify(report), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const client = createClient({ url: "http://127.0.0.1:4318", token: "tok", fetch });
  assert.deepEqual(await client.triggers.checkConnector({ path: "/c/stand-in" }), report);
  assert.deepEqual(
    sent.map((call) => [call.method, call.url, JSON.parse(call.body!)]),
    [["POST", "http://127.0.0.1:4318/api/v1/triggers/check-connector", { path: "/c/stand-in" }]],
  );
});
