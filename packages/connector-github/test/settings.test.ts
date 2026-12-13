// The settings: api with GitHub's address as its default, repo for poll, self for webhooks. A
// missing or wrong one is an error with a sentence.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";

const token = { GITHUB_TOKEN: "test-token" };
const hook = { GITHUB_WEBHOOK_SECRET: "test-secret" };

test("a poll with no repo setting is an error that names it", async () => {
  await assert.rejects(connector.poll({ settings: {}, cursor: null, secrets: token }), /repo/);
});

test("a repo that is not owner/name is an error that says the form", async () => {
  for (const repo of ["acme", "acme/app/extra", "acme/", 12, "acme app/x"]) {
    await assert.rejects(connector.poll({ settings: { repo }, cursor: null, secrets: token }), /owner\/name/, String(repo));
  }
});

test("an api setting that is not an http address is an error", async () => {
  for (const api of [12, "", "ftp://example.com", "api.github.com"]) {
    await assert.rejects(connector.poll({ settings: { repo: "acme/app", api }, cursor: null, secrets: token }), /api/, String(api));
  }
});

test("with no api setting, the connector calls GitHub's own address", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    asked.push(String(url));
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  });
  await connector.poll({ settings: { repo: "acme/app" }, cursor: null, secrets: token });
  assert.deepEqual(asked, ["https://api.github.com/repos/acme/app/issues/events?per_page=100"]);
});

test("an api setting with a trailing slash or a path prefix works, as GitHub Enterprise's /api/v3", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    asked.push(String(url));
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  });
  await connector.poll({ settings: { repo: "acme/app", api: "https://ghe.example.com/api/v3/" }, cursor: null, secrets: token });
  assert.deepEqual(asked, ["https://ghe.example.com/api/v3/repos/acme/app/issues/events?per_page=100"]);
});

test("a GitHub that cannot be reached is an error that names the address", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(connector.poll({ settings: { repo: "acme/app", api: "http://127.0.0.1:9" }, cursor: null, secrets: token }), /127\.0\.0\.1:9/);
});

test("a self setting that is not a login or a list of logins is an error on receive", async () => {
  for (const self of [12, [1], { login: "x" }]) {
    await assert.rejects(
      Promise.resolve().then(() => connector.receive({ settings: { self }, headers: {}, query: {}, body: Buffer.from("{}"), secrets: hook })),
      /self/,
      JSON.stringify(self),
    );
  }
});
