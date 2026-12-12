// The client of createClient, against a fetch the test fakes: the method, path, query, headers and
// body of each call, the SousError of a refused call, how runs.wait polls, and artifacts.read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient, SousError, type Fetch, type FetchInit, type FetchResponse } from "../src/index.js";

interface Sent extends FetchInit {
  url: string;
}

/** An answer with `status`, the text `body` and the content type `type`. */
function answer(status: number, body: string, type = "application/json"): FetchResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : null) },
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
  };
}

/** A client whose fetch records each call and gives the answers of `reply` in turn, or {} for each. */
function fake(reply: (sent: Sent) => FetchResponse = () => answer(200, "{}")) {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    const call = { url, ...init };
    sent.push(call);
    return reply(call);
  };
  return { sent, client: createClient({ url: "http://127.0.0.1:4319/", token: "tok", fetch }) };
}

/** The method, path with its query, and parsed body of a call. */
const shape = (call: Sent) => [call.method, call.url.replace("http://127.0.0.1:4319", ""), call.body === undefined ? undefined : JSON.parse(call.body)];

test("each call sends its method, path, query and body with the token", async () => {
  const { sent, client } = fake();
  await client.health();
  await client.runs.start({ project: "/p", workflow: "ticket", inputs: { ticket: "Fix it" } });
  await client.runs.list({ project: "/p", status: "waiting" });
  await client.runs.list();
  await client.runs.get("r1");
  await client.runs.events("r1", { after: 3 });
  await client.runs.tell("r1", { text: "Use SQLite." });
  await client.runs.approve("r1");
  await client.runs.approve("r1", { exit: "ship", note: "Go." });
  await client.runs.stop("r1");
  await client.runs.resume("r1", { set: ["effort=high"] });
  await client.runs.discard("r1");
  await client.runs.transcript("r1", { entry: "fix.1", after: 10 });
  await client.runs.join("r1", { entry: "fix.1" });
  await client.runs.hold("r1", { entry: "fix.1", pid: 42 });
  await client.runs.release("r1", { entry: "fix.1" });
  await client.runs.open("r1", { entry: "fix.1", app: "terminal" });
  await client.artifacts.list("r1");
  await client.catalog({ project: "/p" });
  await client.catalog.workflow("ticket", { project: "/p" });
  await client.catalog.agent("planner");
  await client.catalog.skill("a b");
  await client.catalog.mcp("tracker");
  await client.check({ project: "/p", name: "ticket" });
  await client.doctor();
  await client.init({ project: "/p" });
  await client.projects();
  await client.joinApps();
  assert.deepEqual(sent.map(shape), [
    ["GET", "/api/v1/health", undefined],
    ["POST", "/api/v1/runs", { project: "/p", workflow: "ticket", inputs: { ticket: "Fix it" } }],
    ["GET", "/api/v1/runs?project=%2Fp&status=waiting", undefined],
    ["GET", "/api/v1/runs", undefined],
    ["GET", "/api/v1/runs/r1", undefined],
    ["GET", "/api/v1/runs/r1/events?after=3", undefined],
    ["POST", "/api/v1/runs/r1/tell", { text: "Use SQLite." }],
    ["POST", "/api/v1/runs/r1/approve", {}],
    ["POST", "/api/v1/runs/r1/approve", { exit: "ship", note: "Go." }],
    ["POST", "/api/v1/runs/r1/stop", {}],
    ["POST", "/api/v1/runs/r1/resume", { set: ["effort=high"] }],
    ["DELETE", "/api/v1/runs/r1", undefined],
    ["GET", "/api/v1/runs/r1/transcript?entry=fix.1&after=10", undefined],
    ["GET", "/api/v1/runs/r1/join?entry=fix.1", undefined],
    ["POST", "/api/v1/runs/r1/hold", { entry: "fix.1", pid: 42 }],
    ["DELETE", "/api/v1/runs/r1/hold", { entry: "fix.1" }],
    ["POST", "/api/v1/runs/r1/open", { entry: "fix.1", app: "terminal" }],
    ["GET", "/api/v1/runs/r1/artifacts", undefined],
    ["GET", "/api/v1/catalog?project=%2Fp", undefined],
    ["GET", "/api/v1/workflows/ticket?project=%2Fp", undefined],
    ["GET", "/api/v1/agents/planner", undefined],
    ["GET", "/api/v1/skills/a%20b", undefined],
    ["GET", "/api/v1/mcp/tracker", undefined],
    ["POST", "/api/v1/check", { project: "/p", name: "ticket" }],
    ["GET", "/api/v1/doctor", undefined],
    ["POST", "/api/v1/init", { project: "/p" }],
    ["GET", "/api/v1/projects", undefined],
    ["GET", "/api/v1/join-apps", undefined],
  ]);
  for (const call of sent) {
    assert.equal(call.headers.authorization, "Bearer tok");
    assert.equal(call.headers["content-type"], call.body === undefined ? undefined : "application/json");
  }
});

test("a refused call throws a SousError with the status and the server's sentence", async () => {
  const { client } = fake(() => answer(409, JSON.stringify({ error: "Nothing waits for an approval." })));
  await assert.rejects(client.runs.approve("r1"), (error: unknown) => {
    assert.ok(error instanceof SousError);
    assert.equal(error.status, 409);
    assert.equal(error.message, "Nothing waits for an approval.");
    assert.equal(error.name, "SousError");
    return true;
  });
  const plain = fake(() => answer(502, "Bad gateway", "text/plain")).client;
  await assert.rejects(plain.health(), { name: "SousError", status: 502, message: "Bad gateway" });
  const empty = fake(() => answer(500, "")).client;
  await assert.rejects(empty.health(), { name: "SousError", status: 500, message: "The server answered 500." });
});

test("runs.wait reads the run until it stops running or something waits", async () => {
  const views = [{ status: "running", waits: [] }, { status: "running", waits: [] }, { status: "running", waits: [{ kind: "approval" }] }];
  const { sent, client } = fake(() => answer(200, JSON.stringify(views.shift() ?? { status: "done", waits: [] })));
  const run = await client.runs.wait("r1", { every: 1 });
  assert.deepEqual(run.waits, [{ kind: "approval" }]);
  assert.equal(sent.length, 3);
  const done = await client.runs.wait("r1", { every: 1 });
  assert.equal(done.status, "done");

  const still = fake(() => answer(200, JSON.stringify({ status: "running", waits: [] }))).client;
  await assert.rejects(still.runs.wait("r2", { every: 5, timeout: 20 }), { message: "Run r2 still runs after 20 ms." });
});

test("artifacts.read gives the bytes and the type the server gave", async () => {
  const { sent, client } = fake(() => answer(200, "# Plan\n", "text/markdown; charset=utf-8"));
  const file = await client.artifacts.read("r1", { entry: "plan.1", file: "plan.md" });
  assert.equal(file.type, "text/markdown; charset=utf-8");
  assert.ok(file.data instanceof ArrayBuffer, "an ArrayBuffer, which a browser turns into a Blob and a data URL");
  assert.equal(new TextDecoder().decode(file.data), "# Plan\n");
  assert.deepEqual(shape(sent[0]!), ["GET", "/api/v1/runs/r1/artifact?entry=plan.1&file=plan.md", undefined]);
});
