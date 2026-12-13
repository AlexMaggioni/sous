// What the server does when a part breaks its contract (triggers design 2.1). A part that answers
// a status HTTP has no place for gets a 500 with a plain sentence, and the server prints the part's
// mistake on stderr. A tick that never settles holds the server's stop for 5 seconds at most, and
// the server prints which part held it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part, PartFactory } from "@sous-run/sdk";
import { serve } from "../src/server.js";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

/** A factory of a part with `prefix` and these fields. */
const partOf =
  (prefix: string, fields: Partial<Part>): PartFactory =>
  () => ({ prefix, answer: async () => ({ status: 200, json: {} }), stop: async () => {}, ...fields });

/** Runs `body` with each write to stderr kept in the list it gets, and gives what it returns. */
async function withStderr<T>(body: (lines: string[]) => Promise<T>): Promise<T> {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    return await body(lines);
  } finally {
    process.stderr.write = write;
  }
}

const json = (text: string) => JSON.parse(text) as { error?: unknown };

test("a hook or a call of a part that answers a status outside 100 to 599 gets a 500 with a sentence, and stderr names the part", async (t) => {
  const w = world(t);
  let status = 99;
  const odd = partOf("odd", {
    hook: async () => ({ status, json: { secret: "the part's own answer" } }),
    answer: async () => ({ status, json: { secret: "the part's own answer" } }),
  });
  const s = await server(t, w, { parts: [odd] });
  const auth = { authorization: `Bearer ${s.token}` };
  for (const next of [99, 1000, 200.5]) {
    status = next;
    await withStderr(async (lines) => {
      const hook = await s.raw("/hooks/x", { method: "POST", body: "{}" });
      assert.equal(hook.status, 500, `a hook that answers ${next}`);
      assert.match(String(json(hook.text).error), /^[A-Z].*\.$/, "the answer is a sentence");
      assert.doesNotMatch(hook.text, /secret|Invalid status/, "the sender sees neither the part's answer nor the error");
      const call = await s.raw("/api/v1/odd/x", { headers: auth });
      assert.equal(call.status, 500, `a call that answers ${next}`);
      assert.match(String(json(call.text).error), /^[A-Z].*\.$/);
      const said = lines.join("");
      assert.match(said, /\bodd\b/, "stderr names the part");
      assert.match(said, new RegExp(`\\b${String(next).replace(".", "\\.")}\\b`), "stderr names the status");
    });
  }
  status = 202;
  assert.equal((await s.raw("/hooks/x", { method: "POST", body: "{}" })).status, 202, "the next answer is served");
});

test("a tick that never settles holds the server's stop for 5 seconds at most, and stderr names the part that held it", async (t) => {
  const w = world(t);
  let ticked = false;
  let stopped = false;
  const hangs = partOf("hangs", {
    tick: () => {
      ticked = true;
      return new Promise<void>(() => {});
    },
    stop: async () => void (stopped = true),
  });
  // serve itself, not the helper, whose stop after the test would wait for the tick as long as it hangs.
  const s = await serve({ home: w.home, port: 0, every: 60_000, parts: [hangs] });
  await w.until("a tick", () => ticked, 3000);
  await withStderr(async (lines) => {
    const began = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((done) => (timer = setTimeout(() => done("late"), 10_000)));
    const ended = await Promise.race([s.stop().then(() => "stopped" as const), late]);
    clearTimeout(timer);
    assert.equal(ended, "stopped", "the stop ends within 10 seconds");
    const took = Date.now() - began;
    assert.ok(took >= 4500 && took < 8000, `the stop waits about 5 seconds, it took ${took} ms`);
    assert.ok(stopped, "the part still stops");
    assert.match(lines.join(""), /\bhangs\b/, "stderr names the part whose tick held the stop");
  });
});
