// Parts of the server (triggers design 2.1 and 8.8). serve takes factories of parts. A part answers
// the calls under /api/v1/<prefix>/ after the base's checks, takes the requests under /hooks/ with
// their raw body and no check, gets a tick every second that never overlaps its last one, adds its
// checks to GET /doctor, and stops when the server stops. A prefix that names a base call is
// refused, and so are two parts with one prefix.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import type { DoctorCheck, Part, PartContext, PartFactory } from "@sous-run/sdk";
import { serve, type ServeOptions } from "../src/server.js";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

/** One call a part got, under /api/v1/<prefix>/ or under /hooks/. */
type Got = Parameters<Part["answer"]>[0] | Parameters<NonNullable<Part["hook"]>>[0];

/** A part with `prefix` that keeps each call it gets and answers it with `fields`' functions, else 200 { ok }. */
function fake(prefix: string, fields: Partial<Part> = {}) {
  const got: Got[] = [];
  const made: PartContext[] = [];
  const part: Part = {
    prefix,
    answer: async (call) => (got.push(call), { status: 200, json: { ok: prefix } }),
    stop: async () => {},
    ...fields,
  };
  const factory: PartFactory = (context) => (made.push(context), part);
  return { got, made, part, factory };
}

/** A port no one listens on, then free again. */
function freePort(): Promise<number> {
  return new Promise((done, failed) => {
    const probe = createServer();
    probe.once("error", failed);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** Whether something listens on `port` of 127.0.0.1. */
function taken(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once("error", () => done(true));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(false)));
  });
}

const json = (text: string) => JSON.parse(text) as unknown;

/** The error serve throws with these options. A server it gives instead stops, and the test fails. */
async function refusal(options: ServeOptions): Promise<unknown> {
  try {
    const served = await serve(options);
    await served.stop();
  } catch (error) {
    return error;
  }
  assert.fail("serve gave a server");
}

test("a part answers calls under its prefix only with the token, the right Host and no Origin of another site", async (t) => {
  const w = world(t);
  const one = fake("fake", { answer: async (call) => (one.got.push(call), { status: 201, json: { took: call.parts } }) });
  const s = await server(t, w, { parts: [one.factory] });
  assert.deepEqual(one.made, [{ url: s.url, token: s.token, home: w.home.home }], "the factory gets the address, the token and the home");
  const auth = { authorization: `Bearer ${s.token}` };

  const right = await s.raw("/api/v1/fake/a/b%20c?x=1", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: '{"n":1}' });
  assert.deepEqual([right.status, json(right.text)], [201, { took: ["a", "b c"] }]);
  const call = one.got.at(-1) as Parameters<Part["answer"]>[0];
  assert.deepEqual([call.method, call.parts, call.query.get("x"), call.body], ["POST", ["a", "b c"], "1", { n: 1 }]);
  const bare = await s.raw("/api/v1/fake", { headers: auth });
  assert.equal(bare.status, 201);
  assert.deepEqual([(one.got.at(-1) as Parameters<Part["answer"]>[0]).parts, (one.got.at(-1) as Parameters<Part["answer"]>[0]).body], [[], {}], "a GET with no body gives {}");

  const before = one.got.length;
  const none = await s.raw("/api/v1/fake/a");
  assert.equal(none.status, 401);
  const host = await s.raw("/api/v1/fake/a", { headers: { ...auth, host: `sous.example:${s.port}` } });
  assert.equal(host.status, 403);
  const origin = await s.raw("/api/v1/fake/a", { headers: { ...auth, origin: "http://sous.example" } });
  assert.equal(origin.status, 403);
  const text = await s.raw("/api/v1/fake/a", { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: "{}" });
  assert.equal(text.status, 415);
  const list = await s.raw("/api/v1/fake/a", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "[1]" });
  assert.equal(list.status, 400);
  assert.equal(one.got.length, before, "the part sees no call the base's checks refuse");

  assert.equal((await s.client.health()).name, "sous", "the base's calls still answer");
  const other = await s.raw("/api/v1/fakes/a", { headers: auth });
  assert.equal(other.status, 404, "only the prefix itself is the part's");
});

test("a part whose prefix names a call of the base is refused, so are two parts with one prefix, and serve then leaves nothing listening", async (t) => {
  const w = world(t);
  for (const prefix of ["runs", "doctor", "workflows", "agents", "health", "join-apps", "notifications"]) {
    const port = await freePort();
    const first = fake("fine");
    let stopped = false;
    first.part.stop = async () => void (stopped = true);
    const error = await refusal({ home: w.home, port, every: 60_000, parts: [first.factory, fake(prefix).factory] });
    assert.match((error as Error).message, new RegExp(`\\b${prefix}\\b`), prefix);
    assert.equal(await taken(port), false, `nothing listens after ${prefix} is refused`);
    assert.equal(existsSync(join(w.home.home, "server.json")), false);
    assert.ok(stopped, "a part made before the refusal stops");
  }
  const port = await freePort();
  assert.match(((await refusal({ home: w.home, port, every: 60_000, parts: [fake("same").factory, fake("same").factory] })) as Error).message, /\bsame\b/);
  assert.equal(await taken(port), false);

  const thrown = new Error("The part could not start.");
  const again = await freePort();
  const error = await refusal({
    home: w.home,
    port: again,
    every: 60_000,
    parts: [
      () => {
        throw thrown;
      },
    ],
  });
  assert.equal(error, thrown, "serve fails with the factory's error");
  assert.equal(await taken(again), false, "a factory that throws leaves nothing listening");
});

test("a hook gets its raw bytes, its path, its query and its lower-case headers, with any Host, no token, any Origin and any method", async (t) => {
  const w = world(t);
  const quiet = fake("quiet");
  const declines = fake("declines", { hook: async (call) => (declines.got.push(call), { status: 404, json: { error: "Not mine." } }) });
  const takes = fake("takes", { hook: async (call) => (takes.got.push(call), { status: 202, json: { took: call.path } }) });
  const s = await server(t, w, { parts: [quiet.factory, declines.factory, takes.factory] });
  const body = 'héllo {"not": json\u0000';

  for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET"]) {
    const sent = method === "GET" ? undefined : body;
    const got = await s.raw("/hooks/my%20proj/nightly?x=1", {
      method,
      headers: { host: "hooks.example.com", origin: "https://sender.example", "X-Hub-Signature": "sha256=abc", "content-type": "application/octet-stream" },
      ...(sent === undefined ? {} : { body: sent }),
    });
    assert.deepEqual([got.status, json(got.text)], [202, { took: ["my proj", "nightly"] }], method);
    const call = takes.got.at(-1) as Parameters<NonNullable<Part["hook"]>>[0];
    assert.equal(call.method, method);
    assert.deepEqual(call.path, ["my proj", "nightly"]);
    assert.equal(call.query.get("x"), "1");
    assert.equal(call.headers["x-hub-signature"], "sha256=abc", "the header names are lower case");
    assert.equal(call.headers.host, "hooks.example.com");
    assert.ok(Buffer.isBuffer(call.body), "the body is raw bytes");
    assert.deepEqual(call.body, Buffer.from(sent ?? ""));
  }
  assert.equal(declines.got.length, 5, "a part that answers 404 passes the hook on to the next");
  assert.equal(quiet.got.length, 0, "a part with no hook gets nothing");

  const exact = Buffer.alloc(1024 * 1024, "a").toString();
  const whole = await s.raw("/hooks/big", { method: "POST", body: exact });
  assert.equal(whole.status, 202, "a body of exactly 1 MB passes");
  assert.equal((takes.got.at(-1) as Parameters<NonNullable<Part["hook"]>>[0]).body!.length, 1024 * 1024);
});

test("a hook body over 1 MB reaches no part as bytes, and a hook no part takes answers 404", async (t) => {
  const w = world(t);
  const takes = fake("takes", { hook: async (call) => (takes.got.push(call), { status: 200, json: {} }) });
  const s = await server(t, w, { parts: [takes.factory] });
  const over = await s.raw("/hooks/big", { method: "POST", body: Buffer.alloc(1024 * 1024 + 1, "a").toString() });
  assert.equal(over.status, 200, "the server answers what the part answers");
  const call = takes.got[0] as Parameters<NonNullable<Part["hook"]>>[0];
  assert.deepEqual([takes.got.length, call.body, call.tooLarge], [1, undefined, true], "the part gets no byte of the body, and tooLarge");
  const after = await s.raw("/hooks/small", { method: "POST", body: "{}" });
  assert.equal(after.status, 200, "the server takes the next hook");

  const declines = fake("declines", { hook: async () => ({ status: 404, json: { error: "Not mine." } }) });
  const t2 = await server(t, world(t), { parts: [declines.factory] });
  assert.equal((await t2.raw("/hooks/x", { method: "POST", body: "{}" })).status, 404, "every part answers 404");
  const bare = await server(t, world(t));
  const none = await bare.raw("/hooks/x", { method: "POST", body: "{}" });
  assert.equal(none.status, 404, "no part");
  assert.equal(typeof (json(none.text) as { error: unknown }).error, "string");
});

test("a part that throws in its hook answers 500 with a sentence, and the next request is served", async (t) => {
  const w = world(t);
  let calls = 0;
  const flaky = fake("flaky", {
    hook: async () => {
      calls += 1;
      if (calls === 1) throw new Error("The part broke.");
      return { status: 200, json: { calls } };
    },
  });
  const s = await server(t, w, { parts: [flaky.factory] });
  const broke = await s.raw("/hooks/x", { method: "POST", body: "{}" });
  assert.equal(broke.status, 500);
  const error = (json(broke.text) as { error: unknown }).error;
  assert.equal(typeof error, "string");
  assert.match(error as string, /\.$/, "the answer is a sentence");
  const next = await s.raw("/hooks/x", { method: "POST", body: "{}" });
  assert.deepEqual([next.status, json(next.text)], [200, { calls: 2 }]);
  assert.equal((await s.client.health()).name, "sous");
});

test("ticks come about once a second, a slow tick is skipped and never overlaps, and a tick that throws does not stop the next", async (t) => {
  const w = world(t);
  let fast = 0;
  let slow = 0;
  let running = 0;
  let most = 0;
  let thrown = 0;
  const quick = fake("quick", { tick: async () => void (fast += 1) });
  const long = fake("long", {
    tick: async () => {
      slow += 1;
      running += 1;
      most = Math.max(most, running);
      await sleep(2500);
      running -= 1;
    },
  });
  const throws = fake("throws", {
    tick: async () => {
      thrown += 1;
      throw new Error("The tick broke.");
    },
  });
  await server(t, w, { parts: [quick.factory, long.factory, throws.factory] });
  await sleep(5200);
  assert.ok(fast >= 4 && fast <= 7, `about one tick a second, got ${fast} in 5.2 seconds`);
  assert.ok(thrown >= 4 && thrown <= 7, `a tick that throws does not stop the next, got ${thrown}`);
  assert.equal(most, 1, "two ticks of one part never overlap");
  assert.equal(slow, 2, "a tick of 2.5 seconds runs twice in 5.2 seconds, its part skipped while it runs");
});

test("stop() of the server stops the timer, then awaits each part's stop", async (t) => {
  const w = world(t);
  let ticks = 0;
  const order: string[] = [];
  const parts = ["one", "two"].map((name) =>
    fake(name, {
      tick: async () => void (ticks += 1),
      stop: async () => {
        await sleep(300);
        order.push(name);
      },
    }),
  );
  const s = await server(t, w, { parts: parts.map((part) => part.factory) });
  await w.until("a tick", () => ticks > 0, 3000);
  await s.stop();
  assert.deepEqual(order.sort(), ["one", "two"], "stop() resolves after each part's stop");
  const after = ticks;
  await sleep(1500);
  assert.equal(ticks, after, "no tick after the stop");
});

test("GET /doctor adds each part's checks, and a part whose checks throw shows as one failed check that names its prefix and the error", async (t) => {
  const w = world(t);
  const mine: DoctorCheck = { name: "Trigger nightly", state: "ok", text: "ok" };
  const good = fake("good", { checks: async () => [mine] });
  const silent = fake("silent");
  const bad = fake("bad", {
    checks: async () => {
      throw new Error("The trigger file does not read.");
    },
  });
  const s = await server(t, w, { parts: [good.factory, silent.factory, bad.factory] });
  const doctor = await s.client.doctor();
  const failed = doctor.checks.at(-1)!;
  assert.deepEqual(doctor.checks.at(-2), mine);
  assert.equal(failed.state, "failed");
  assert.match(`${failed.name} ${failed.text}`, /\bbad\b/);
  assert.match(failed.text, /The trigger file does not read\./);
  assert.equal(doctor.ok, false);
  assert.ok(doctor.checks.some((check) => check.name === "Server"), "the base's checks stay");

  const alone = await server(t, world(t), { parts: [good.factory, silent.factory] });
  const base = await alone.client.doctor();
  assert.equal(base.checks.length, doctor.checks.length - 1, "a part with no checks adds none");
});

// A hook body over 1 MB (triggers design 2.1 and 4.2): the server reads at most 1 MB of it, then
// hands the request to the parts' hooks with no body and `tooLarge`, as it hands any other hook, and
// answers what the part that takes it answers. When no part takes it, the server's 404 stays.

type HookCall = Parameters<NonNullable<Part["hook"]>>[0];

/** A part that keeps each hook it gets and answers it with `answer`. */
function hooked(prefix: string, answer: (call: HookCall) => { status: number; json: unknown }) {
  const got: HookCall[] = [];
  const part: Part = { prefix, answer: async () => ({ status: 200, json: {} }), stop: async () => {}, hook: async (call) => (got.push(call), answer(call)) };
  const factory: PartFactory = () => part;
  return { got, factory };
}

test("a hook body over 1 MB reaches the parts' hooks with no body and tooLarge, and the server answers what the part answers", async (t) => {
  const declines = hooked("declines", () => ({ status: 404, json: { error: "Not mine." } }));
  const takes = hooked("takes", (call) => (call.tooLarge ? { status: 413, json: { outcome: "refused" } } : { status: 202, json: { size: call.body.length } }));
  const s = await server(t, world(t), { parts: [declines.factory, takes.factory] });

  const over = await s.raw("/hooks/proj/big?token=x", { method: "POST", headers: { "x-signature-256": "sha256=abc" }, body: Buffer.alloc(1024 * 1024 + 1, "a").toString() });
  assert.deepEqual([over.status, json(over.text)], [413, { outcome: "refused" }]);
  for (const got of [declines.got, takes.got]) {
    const call = got.at(-1)!;
    assert.deepEqual([call.method, call.path, call.query.get("token"), call.headers["x-signature-256"]], ["POST", ["proj", "big"], "x", "sha256=abc"]);
    assert.equal(call.tooLarge, true);
    assert.equal(call.body, undefined, "the part gets no part of the body");
  }

  const small = await s.raw("/hooks/proj/small", { method: "POST", body: "{}" });
  assert.deepEqual([small.status, json(small.text)], [202, { size: 2 }], "the server takes the next hook");
  assert.equal(takes.got.at(-1)!.tooLarge, undefined, "a body of 1 MB or less has no tooLarge");

  const only = hooked("only", () => ({ status: 404, json: { error: "Not mine." } }));
  const t2 = await server(t, world(t), { parts: [only.factory] });
  const none = await t2.raw("/hooks/proj/big", { method: "POST", body: Buffer.alloc(1024 * 1024 + 1, "a").toString() });
  assert.deepEqual([none.status, json(none.text)], [404, { error: "No part takes this hook." }], "no part takes it");
  assert.equal(only.got.length, 1);
});
