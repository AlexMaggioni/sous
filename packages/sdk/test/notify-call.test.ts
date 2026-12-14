// The client's call for POST /notifications (triggers design 8.7), against a fetch the test fakes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient, type Fetch, type FetchInit } from "../src/index.js";

test("notify posts the title and the text to /notifications with the token, and gives whether it was sent", async () => {
  const sent: Array<FetchInit & { url: string }> = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, ...init });
    return { status: 200, ok: true, headers: { get: () => "application/json" }, text: async () => '{"sent":true}', arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const client = createClient({ url: "http://127.0.0.1:4318", token: "tok", fetch });
  assert.deepEqual(await client.notify({ title: "Trigger nightly", text: "Its connector failed." }), { sent: true });
  assert.equal(sent.length, 1);
  const [call] = sent;
  assert.deepEqual([call!.method, call!.url, JSON.parse(call!.body!)], ["POST", "http://127.0.0.1:4318/api/v1/notifications", { title: "Trigger nightly", text: "Its connector failed." }]);
  assert.equal(call!.headers.authorization, "Bearer tok");
  assert.equal(call!.headers["content-type"], "application/json");
});
