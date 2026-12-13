// A hook body over 1 MB (triggers design 2.1 and 4.2): the server reads at most 1 MB of it, then
// hands the request to the parts' hooks with no body and `tooLarge`, as it hands any other hook, and
// answers what the part that takes it answers. When no part takes it, the server's 404 stays.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part, PartFactory } from "@sous-run/sdk";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

type HookCall = Parameters<NonNullable<Part["hook"]>>[0];

/** A part that keeps each hook it gets and answers it with `answer`. */
function hooked(prefix: string, answer: (call: HookCall) => { status: number; json: unknown }) {
  const got: HookCall[] = [];
  const part: Part = { prefix, answer: async () => ({ status: 200, json: {} }), stop: async () => {}, hook: async (call) => (got.push(call), answer(call)) };
  const factory: PartFactory = () => part;
  return { got, factory };
}

const json = (text: string): unknown => JSON.parse(text);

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
