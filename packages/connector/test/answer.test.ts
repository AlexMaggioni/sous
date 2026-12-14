import assert from "node:assert/strict";
import { test } from "node:test";
import { answerCall, type ConnectorDefinition } from "../src/answer.js";
import type { Delivery } from "../src/index.js";

const delivery: Delivery = {
  id: "9",
  source: "example",
  kind: "labeled",
  item: "example:3",
  at: "2026-12-13T10:00:00Z",
  labels: ["sous"],
  raw: { n: 9 },
};

/** Calls the program with a verb, a request and an environment. */
function call(definition: ConnectorDefinition, verb: string | undefined, request: unknown, env: Record<string, string> = {}) {
  const argv = ["node", "/connectors/example.mjs", ...(verb === undefined ? [] : [verb])];
  const stdin = typeof request === "string" ? request : JSON.stringify(request);
  return answerCall(definition, { argv, stdin, env });
}

/** The error sentence of an output, after checking that it is an error. */
function errorOf(output: { answer: unknown; code: number }): string {
  assert.equal(output.code, 1, JSON.stringify(output.answer));
  const answer = output.answer as { error?: unknown };
  assert.deepEqual(Object.keys(answer), ["error"]);
  assert.equal(typeof answer.error, "string");
  return answer.error as string;
}

test("describe lists the name, the version, the secrets and only the verbs defined", async () => {
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.2.3",
    secrets: ["EXAMPLE_TOKEN"],
    poll: () => ({ deliveries: [], cursor: "0" }),
    report: () => undefined,
  };
  const output = await call(definition, "describe", {});
  assert.deepEqual(output, {
    answer: { name: "example", version: "1.2.3", verbs: ["poll", "report"], secrets: ["EXAMPLE_TOKEN"] },
    code: 0,
  });
});

test("describe of a connector with no secrets and only receive", async () => {
  const output = await call({ name: "hooks", version: "0.1.0", receive: () => ({ accept: false, why: "No." }) }, "describe", "");
  assert.deepEqual(output, { answer: { name: "hooks", version: "0.1.0", verbs: ["receive"], secrets: [] }, code: 0 });
});

test("poll gets the settings, the cursor and the secrets, and its answer is written", async () => {
  let got: unknown;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets: ["EXAMPLE_TOKEN"],
    poll: (polled) => {
      got = polled;
      return { deliveries: [delivery], cursor: "9" };
    },
  };
  const output = await call(definition, "poll", { settings: { api: "http://127.0.0.1:9" }, cursor: "8" }, { EXAMPLE_TOKEN: "t0k", OTHER: "no" });
  assert.deepEqual(got, { settings: { api: "http://127.0.0.1:9" }, cursor: "8", secrets: { EXAMPLE_TOKEN: "t0k" } });
  assert.deepEqual(output, { answer: { deliveries: [delivery], cursor: "9" }, code: 0 });
});

test("a poll with no cursor or settings gets null and empty settings", async () => {
  let got: unknown;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    poll: (polled) => {
      got = polled;
      return { deliveries: [], cursor: "1" };
    },
  };
  const output = await call(definition, "poll", {});
  assert.deepEqual(got, { settings: {}, cursor: null, secrets: {} });
  assert.deepEqual(output, { answer: { deliveries: [], cursor: "1" }, code: 0 });
});

test("receive gets the headers with lower-case names and the raw body", async () => {
  const body = Buffer.from('{"action":"labeled","emoji":"é"}\n', "utf8");
  let got: { headers: Record<string, string>; body: Buffer; settings: unknown; secrets: unknown } | undefined;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets: ["EXAMPLE_SECRET"],
    receive: (received) => {
      got = received;
      return { accept: true, deliveries: [delivery] };
    },
  };
  const request = { settings: { repo: "acme/app" }, headers: { "X-Hub-Signature-256": "sha256=ab", "Content-Type": "application/json" }, body64: body.toString("base64") };
  const output = await call(definition, "receive", request, { EXAMPLE_SECRET: "s3cret" });
  assert.deepEqual(output, { answer: { accept: true, deliveries: [delivery] }, code: 0 });
  assert.ok(got);
  assert.deepEqual(got.headers, { "x-hub-signature-256": "sha256=ab", "content-type": "application/json" });
  assert.ok(Buffer.isBuffer(got.body));
  assert.ok(got.body.equals(body));
  assert.deepEqual(got.settings, { repo: "acme/app" });
  assert.deepEqual(got.secrets, { EXAMPLE_SECRET: "s3cret" });
});

test("receive can refuse a request with its reason", async () => {
  const definition: ConnectorDefinition = { name: "example", version: "1.0.0", receive: () => ({ accept: false, why: "The signature does not match." }) };
  const output = await call(definition, "receive", { headers: {}, body64: "" });
  assert.deepEqual(output, { answer: { accept: false, why: "The signature does not match." }, code: 0 });
});

test("report gets the whole request and the secrets, and answers ok once it returns", async () => {
  let got: unknown;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets: ["EXAMPLE_TOKEN"],
    report: async (reported) => {
      got = reported;
      return "posted";
    },
  };
  const request = {
    settings: { repo: "acme/app" },
    item: "example:3",
    delivery,
    status: "done",
    text: "The run is done.",
    run: "run-1",
    link: "https://example.com/pull/4",
    results: { link: "https://example.com/pull/4" },
  };
  const output = await call(definition, "report", request, { EXAMPLE_TOKEN: "t0k" });
  assert.deepEqual(output, { answer: { ok: true }, code: 0 });
  assert.deepEqual(got, { ...request, secrets: { EXAMPLE_TOKEN: "t0k" } });
});

test("a declared secret missing from the environment is an error that names it, and the verb does not run", async () => {
  let ran = false;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets: ["EXAMPLE_TOKEN", "EXAMPLE_SECRET"],
    poll: () => {
      ran = true;
      return { deliveries: [], cursor: "0" };
    },
  };
  const missing = errorOf(await call(definition, "poll", { settings: {}, cursor: null }, { EXAMPLE_TOKEN: "t0k" }));
  assert.ok(missing.includes("EXAMPLE_SECRET"), missing);
  assert.ok(!missing.includes("EXAMPLE_TOKEN"), missing);
  const empty = errorOf(await call(definition, "poll", { settings: {}, cursor: null }, { EXAMPLE_TOKEN: "", EXAMPLE_SECRET: "s" }));
  assert.ok(empty.includes("EXAMPLE_TOKEN"), empty);
  assert.equal(ran, false);
});

test("a verb the connector lacks is an error", async () => {
  const definition: ConnectorDefinition = { name: "example", version: "1.0.0", poll: () => ({ deliveries: [], cursor: "0" }) };
  for (const verb of ["receive", "report"]) {
    const sentence = errorOf(await call(definition, verb, { settings: {} }));
    assert.ok(sentence.includes(verb), sentence);
  }
});

test("a verb the protocol lacks, or no verb, is an error", async () => {
  const definition: ConnectorDefinition = { name: "example", version: "1.0.0", poll: () => ({ deliveries: [], cursor: "0" }) };
  const unknown = errorOf(await call(definition, "fetch", {}));
  assert.ok(unknown.includes("fetch"), unknown);
  const none = errorOf(await call(definition, undefined, {}));
  assert.match(none, /verb/);
});

test("a request that is not JSON, or of the wrong shape, is an error", async () => {
  let ran = false;
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    poll: () => {
      ran = true;
      return { deliveries: [], cursor: "0" };
    },
    receive: () => {
      ran = true;
      return { accept: false, why: "No." };
    },
    report: () => {
      ran = true;
    },
  };
  assert.match(errorOf(await call(definition, "poll", "{settings")), /JSON/);
  errorOf(await call(definition, "poll", "[]"));
  assert.match(errorOf(await call(definition, "poll", { settings: "acme/app" })), /settings/);
  assert.match(errorOf(await call(definition, "poll", { cursor: 7 })), /cursor/);
  assert.match(errorOf(await call(definition, "receive", { headers: {} })), /body64/);
  assert.match(errorOf(await call(definition, "receive", { headers: {}, body64: "not base64!" })), /body64/);
  assert.match(errorOf(await call(definition, "receive", { headers: { a: 1 }, body64: "" })), /headers/);
  assert.match(errorOf(await call(definition, "report", { delivery, status: "finished", text: "x", run: "r", results: {} })), /status/);
  assert.match(errorOf(await call(definition, "report", { delivery: { id: "1" }, status: "done", text: "x", run: "r", results: {} })), /delivery/);
  assert.equal(ran, false);
});

test("an error the function throws is the error sentence", async () => {
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    poll: async () => {
      throw new Error("GitHub answered 401: Bad credentials.");
    },
  };
  assert.equal(errorOf(await call(definition, "poll", {})), "GitHub answered 401: Bad credentials.");
});

test("a bad delivery is refused with a sentence that names its problem", async () => {
  const bad = { ...delivery, at: "yesterday" };
  const polling: ConnectorDefinition = { name: "example", version: "1.0.0", poll: () => ({ deliveries: [delivery, bad], cursor: "1" }) as never };
  const polled = errorOf(await call(polling, "poll", {}));
  assert.match(polled, /Delivery 2/);
  assert.match(polled, /\bat\b/);
  const receiving: ConnectorDefinition = { name: "example", version: "1.0.0", receive: () => ({ accept: true, deliveries: [{ ...delivery, id: "" }] }) };
  const received = errorOf(await call(receiving, "receive", { headers: {}, body64: "" }));
  assert.match(received, /Delivery 1/);
  assert.match(received, /\bid\b/);
});

test("a poll answer without a cursor is refused", async () => {
  const definition: ConnectorDefinition = { name: "example", version: "1.0.0", poll: () => ({ deliveries: [] }) as never };
  assert.match(errorOf(await call(definition, "poll", {})), /cursor/);
});
