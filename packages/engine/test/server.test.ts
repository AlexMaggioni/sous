// The server's checks and files (design 9.2): an API call needs the token of server.json, the Host
// of 127.0.0.1 or localhost, no Origin of another site and JSON for a body. server.json holds the
// address and the token, readable by the user alone, and goes at a clean stop. A taken port gives
// the design's sentence, and the page's index.html carries the token, with the CSP headers. The
// dev command's serve, which starts the server until the CLI's `sous serve` exists, names a wrong
// option.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { VERSION } from "../src/home.js";
import { serve } from "../src/server.js";
import { dev } from "./helpers/dev.js";
import { rawCall, server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

const CSP = "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const NO_TOKEN = { error: "This call needs the token of server.json, as authorization: Bearer <token>." };

test("an API call needs the token, a Host of 127.0.0.1 or localhost, no Origin of another site, and JSON for a body", async (t) => {
  const w = world(t);
  const s = await server(t, w);
  const auth = { authorization: `Bearer ${s.token}` };
  const json = (text: string) => JSON.parse(text) as unknown;

  const none = await s.raw("/api/v1/health");
  assert.deepEqual([none.status, json(none.text)], [401, NO_TOKEN]);
  const wrong = await s.raw("/api/v1/health", { headers: { authorization: `Bearer ${s.token.slice(1)}x` } });
  assert.deepEqual([wrong.status, json(wrong.text)], [401, NO_TOKEN]);
  const short = await s.raw("/api/v1/health", { headers: { authorization: "Bearer x" } });
  assert.equal(short.status, 401);

  const host = await s.raw("/api/v1/health", { headers: { ...auth, host: `sous.example:${s.port}` } });
  assert.deepEqual([host.status, json(host.text)], [403, { error: "This server answers only at 127.0.0.1 or localhost." }]);
  const port = await s.raw("/api/v1/health", { headers: { ...auth, host: `127.0.0.1:${s.port + 1}` } });
  assert.equal(port.status, 403, "a Host with another port is another server");
  const origin = await s.raw("/api/v1/health", { headers: { ...auth, origin: "http://sous.example" } });
  assert.deepEqual([origin.status, json(origin.text)], [403, { error: "Only the page itself may call this server." }]);

  const text = await s.raw("/api/v1/runs", { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: "{}" });
  assert.deepEqual([text.status, json(text.text)], [415, { error: "A call with a body sends JSON." }]);
  const form = await s.raw("/api/v1/runs", { method: "POST", headers: { ...auth, "content-type": "application/x-www-form-urlencoded" }, body: "a=b" });
  assert.equal(form.status, 415);
  const bare = await s.raw("/api/v1/runs", { method: "POST", headers: auth });
  assert.equal(bare.status, 415, "a POST says it sends JSON even with no body");
  const deleted = await s.raw("/api/v1/runs/20990101-000000-abc/hold", { method: "DELETE", headers: { ...auth, "content-type": "text/plain" }, body: "{}" });
  assert.equal(deleted.status, 415, "a DELETE with a body sends JSON too");
  for (const type of ["application/json-patch+json", "application/jsonx", "application/json-seq; charset=utf-8"]) {
    const near = await s.raw("/api/v1/runs", { method: "POST", headers: { ...auth, "content-type": type }, body: "{}" });
    assert.deepEqual([near.status, json(near.text)], [415, { error: "A call with a body sends JSON." }], type);
  }
  const notObject = await s.raw("/api/v1/runs", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "[1]" });
  assert.deepEqual([notObject.status, json(notObject.text)], [400, { error: "The body is not a JSON object of at most 1 MB." }]);
  for (const type of ["application/json; charset=utf-8", "Application/JSON;charset=UTF-8", "application/json ; charset=utf-8"]) {
    const withParameter = await s.raw("/api/v1/runs", { method: "POST", headers: { ...auth, "content-type": type }, body: "[1]" });
    assert.equal(withParameter.status, 400, `${type} is JSON, so the call reads the body`);
  }

  const right = await s.raw("/api/v1/health", { headers: auth });
  assert.equal(right.status, 200);
  assert.equal(right.headers["content-type"], "application/json; charset=utf-8");
  assert.deepEqual(json(right.text), { name: "sous", version: VERSION, home: w.home.home, pid: process.pid });
  const local = await s.raw("/api/v1/health", { headers: { ...auth, host: `localhost:${s.port}`, origin: `http://localhost:${s.port}` } });
  assert.equal(local.status, 200, "localhost and the page's own Origin pass");
  assert.deepEqual(await s.client.health(), json(right.text));

  const other = await s.raw("/api/v2/health", { headers: auth });
  assert.deepEqual([other.status, json(other.text)], [404, { error: "There is no such call." }]);
  const unknown = await s.raw("/api/v1/nothing", { headers: auth });
  assert.deepEqual([unknown.status, json(unknown.text)], [404, { error: "There is no such call." }]);
  const escape = await s.raw("/api/v1/runs/%zz", { headers: auth });
  assert.deepEqual([escape.status, json(escape.text)], [400, { error: "The path has a % that starts no escape." }]);
});

test("server.json holds the address and the token, readable by the user alone, and a clean stop removes it", async (t) => {
  const w = world(t);
  const s = await server(t, w);
  const file = join(w.home.home, "server.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const data = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  assert.deepEqual(data, { pid: process.pid, url: `http://127.0.0.1:${s.port}`, token: s.token, version: VERSION, startedAt: data.startedAt });
  assert.equal(s.url, data.url);
  assert.notEqual(s.port, 0, "server.json holds the port the server got");
  assert.ok(!Number.isNaN(Date.parse(String(data.startedAt))));
  assert.ok(s.token.length >= 40, "the token is long");

  await s.stop();
  await s.closed;
  assert.ok(!existsSync(file));
  await assert.rejects(rawCall(`${s.url}/api/v1/health`), "the port is closed");

  const abort = new AbortController();
  const again = await serve({ home: w.home, port: 0, signal: abort.signal });
  assert.ok(existsSync(file));
  abort.abort();
  await again.closed;
  assert.ok(!existsSync(file), "an abort is a clean stop");
});

test("a port that another server holds gives the sentence that says how to choose another", async (t) => {
  const w = world(t);
  const s = await server(t, w);
  const other = world(t);
  await assert.rejects(serve({ home: other.home, port: s.port }), { message: `Port ${s.port} is taken. Set \`port\` in ${other.home.config} or pass --port.` });
  assert.ok(!existsSync(join(other.home.home, "server.json")));
});

test("the page's index.html comes with the token in a meta tag and the CSP headers, for any path but the API's", async (t) => {
  const w = world(t);
  const page = join(w.dir, "page");
  mkdirSync(join(page, "assets"), { recursive: true });
  writeFileSync(join(page, "index.html"), "<!doctype html><html><head><title>sous</title></head><body></body></html>");
  writeFileSync(join(page, "assets", "app-1a2b.js"), "console.log(1);");
  const s = await server(t, w, { page });

  for (const path of ["/", "/runs/20990101-000000-abc"]) {
    const index = await s.raw(path);
    assert.equal(index.status, 200, path);
    assert.equal(index.headers["content-type"], "text/html; charset=utf-8");
    assert.ok(index.text.includes(`<meta name="sous-token" content="${s.token}">\n</head>`), index.text);
    assert.equal(index.headers["content-security-policy"], CSP);
    assert.deepEqual([index.headers["x-frame-options"], index.headers["x-content-type-options"], index.headers["referrer-policy"], index.headers["cache-control"]], ["DENY", "nosniff", "no-referrer", "no-store"]);
  }
  const asset = await s.raw("/assets/app-1a2b.js");
  assert.deepEqual([asset.status, asset.text, asset.headers["cache-control"]], [200, "console.log(1);", "public, max-age=31536000, immutable"]);
  assert.equal(asset.headers["content-security-policy"], CSP);
  assert.equal((await s.raw("/assets/nope.js")).status, 404);
  assert.equal((await s.raw("/", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 404, "the page takes only GET");
  assert.equal((await s.raw("/", { headers: { host: `sous.example:${s.port}` } })).status, 403, "the page checks the Host too");

  const bare = world(t);
  const without = await server(t, bare);
  const missing = await without.raw("/");
  assert.deepEqual([missing.status, missing.text], [503, "The page is not built. Run pnpm build."]);
});

test("the dev command's serve names a wrong option", (t) => {
  const w = world(t);
  const cases: [string[], string][] = [
    [["--port", "x"], "--port takes a number from 0 to 65535."],
    [["--port"], "--port needs a value."],
    [["--open", "now"], "serve takes --port, --page and --no-open, not --open."],
  ];
  for (const [args, message] of cases) {
    const ran = dev(["serve", ...args], { home: w.home.home });
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }
});
