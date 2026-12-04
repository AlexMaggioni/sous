// The proxy that live story 9 uses to fake a usage limit, test/live/limit-proxy.ts, against a fake
// upstream on 127.0.0.1. It needs no login and reaches no real API. The requests carry a made-up
// token and made-up bodies, so no check sends or prints a real token or a real body. Each request
// goes to the address that the run's --env-file gives the member, as story 9 writes it and as sous
// reads it.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runEnv } from "../src/env.js";
import { limitProxy, type LimitProxy } from "./live/limit-proxy.js";

const TOKEN = "sk-ant-oat01-made-up-for-the-test";
const WORD = "CODE-WORD-1";
const TEXT = "text-only-in-a-body";

/** A fake upstream that answers each request with answer, and keeps what each one sent. */
async function upstream(t: TestContext, answer: (res: ServerResponse) => void) {
  const got: { path: string; authorization?: string; body: string }[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      got.push({ path: req.url ?? "", authorization: req.headers.authorization, body: Buffer.concat(chunks).toString("utf8") });
      answer(res);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got };
}

/** The proxy's address as the member's turn gets it: story 9 writes it in the run's --env-file, and sous reads that file. */
function baseUrl(t: TestContext, proxy: LimitProxy): string {
  const dir = mkdtempSync(join(tmpdir(), "limit-proxy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const envFile = join(dir, "limit.env");
  writeFileSync(envFile, `ANTHROPIC_BASE_URL=${proxy.url}\n`);
  const url = runEnv({ envFile }).ANTHROPIC_BASE_URL;
  assert.equal(url, proxy.url, "the run's --env-file gives the member the proxy's address");
  return url;
}

/** How one request through the proxy ended: its status and body, or the error that cut it, or a hang. */
interface Outcome {
  status?: number;
  headers?: IncomingMessage["headers"];
  body: string;
  ended: "end" | "error" | "hang";
}

/** Sends one POST through the proxy and waits up to three seconds for its answer to end. */
function send(url: string, path: string, body: string): Promise<Outcome> {
  return new Promise((done) => {
    const outcome: Outcome = { body: "", ended: "hang" };
    const finish = (ended: Outcome["ended"]) => {
      clearTimeout(timer);
      outcome.ended = ended;
      done(outcome);
    };
    const timer = setTimeout(() => {
      req.destroy();
      finish("hang");
    }, 3000);
    const req = request(`${url}${path}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } }, (res) => {
      outcome.status = res.statusCode;
      outcome.headers = res.headers;
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (outcome.body += chunk));
      res.on("end", () => finish("end"));
      res.on("error", () => finish("error"));
    });
    req.on("error", () => finish("error"));
    req.end(body);
  });
}

/** A body like claude's, with a model, an effort and some text. */
const message = (text: string) => JSON.stringify({ model: "claude-haiku-5-5", output_config: { effort: "low" }, messages: [{ role: "user", content: text }], stream: true });

test("the limit starts at the first message that holds the word, rejects every message until the reset, and forwards the rest", async (t) => {
  const api = await upstream(t, (res) => res.writeHead(200, { "content-type": "text/event-stream" }).end("event: done\ndata: {}\n\n"));
  // The reset is whole seconds ahead of the limit's start, so 5 leaves at least 4 s for the sends before it.
  const proxy = await limitProxy(t, WORD, 5, api.url);
  const url = baseUrl(t, proxy);

  const before = await send(url, "/v1/messages?beta=true", message(TEXT));
  assert.equal(before.status, 200);
  assert.equal(proxy.resetAt(), undefined, "a message without the word starts no limit");

  const counted = await send(url, "/v1/messages/count_tokens?beta=true", message(WORD));
  assert.equal(counted.status, 200, "only POST /v1/messages starts the limit");

  const limited = await send(url, "/v1/messages?beta=true", message(WORD));
  const resetAt = proxy.resetAt();
  assert.ok(resetAt, "the message with the word starts the limit");
  assert.equal(limited.status, 429);
  assert.equal(JSON.parse(limited.body).error.type, "rate_limit_error");
  assert.equal(limited.headers?.["anthropic-ratelimit-unified-status"], "rejected");
  assert.equal(limited.headers?.["anthropic-ratelimit-unified-reset"], String(resetAt));
  assert.equal(limited.headers?.["anthropic-ratelimit-unified-5h-status"], "rejected");

  const during = await send(url, "/v1/messages?beta=true", message("no word in this one"));
  assert.equal(during.status, 429, "every message before the reset meets the limit");
  const other = await send(url, "/api/hello", "{}");
  assert.equal(other.status, 200, "other paths go through during the limit");

  await new Promise((done) => setTimeout(done, Math.max(0, resetAt * 1000 - Date.now()) + 50));
  const after = await send(url, "/v1/messages?beta=true", message(WORD));
  assert.equal(after.status, 200, "a message after the reset goes through, word or not");
  assert.equal(proxy.resetAt(), resetAt, "the limit starts once");

  assert.equal(proxy.rejected(), 2);
  assert.equal(proxy.forwarded(), 4);
  assert.deepEqual(
    proxy.messages().map(({ rejected, model, effort }) => ({ rejected, model, effort })),
    [false, true, true, false].map((rejected) => ({ rejected, model: "claude-haiku-5-5", effort: "low" })),
    "the proxy keeps each message's model and effort, and whether it rejected it",
  );
  assert.ok(proxy.messages().every((m, i, all) => i === 0 || m.at >= all[i - 1]!.at));

  assert.deepEqual(
    api.got.map((r) => r.path),
    ["/v1/messages?beta=true", "/v1/messages/count_tokens?beta=true", "/api/hello", "/v1/messages?beta=true"],
  );
  assert.ok(api.got.every((r) => r.authorization === `Bearer ${TOKEN}`), "the login reaches the API unchanged");
  assert.equal(api.got[0]!.body, message(TEXT), "the body reaches the API unchanged");
  const lines = proxy.lines().join("\n");
  assert.ok(!lines.includes(TOKEN) && !lines.includes(WORD) && !lines.includes(TEXT), "the lines hold no header and no body");
});

test("an answer the API cuts mid-stream ends in an error at the client, not a hang or a clean end", async (t) => {
  const api = await upstream(t, (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: first\ndata: {}\n\n", () => setTimeout(() => res.socket!.destroy(), 100));
  });
  const proxy = await limitProxy(t, WORD, 15, api.url);
  const url = baseUrl(t, proxy);
  const cut = await send(url, "/v1/messages", message(TEXT));
  assert.equal(cut.status, 200);
  assert.match(cut.body, /event: first/, "the client got the part the API sent");
  assert.equal(cut.ended, "error");
});

test("an answer the API resets mid-stream ends in an error at the client, not a clean end", async (t) => {
  const api = await upstream(t, (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: first\ndata: {}\n\n", () => setTimeout(() => res.socket!.resetAndDestroy(), 100));
  });
  const proxy = await limitProxy(t, WORD, 15, api.url);
  const url = baseUrl(t, proxy);
  const cut = await send(url, "/v1/messages", message(TEXT));
  assert.equal(cut.status, 200);
  assert.match(cut.body, /event: first/, "the client got the part the API sent");
  assert.equal(cut.ended, "error");
});

test("an API that cannot be reached gives the client a 502", async (t) => {
  const closed = createServer();
  await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
  const gone = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
  await new Promise<void>((done) => closed.close(() => done()));
  const proxy = await limitProxy(t, WORD, 15, gone);
  const url = baseUrl(t, proxy);
  const down = await send(url, "/v1/messages", message(TEXT));
  assert.equal(down.status, 502);
  assert.equal(down.ended, "end");
  assert.match(proxy.lines().join("\n"), /^POST \/v1\/messages upstream ECONNREFUSED$/m);
});
