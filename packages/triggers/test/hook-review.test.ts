// The webhook after ticket 6's review: a hook refused with 404 tells the sender no more than an
// address that matches nothing; a secrets.env that cannot be read answers 503 with an `error` line;
// a mapped `at` counts only as an ISO date-time with its zone; and the bearer's scheme and a
// signature's hex compare without regard to case.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { chmod, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";

const BEARER = "bearer-9e1c55";
const SIGNING = "signing-key-73fa";

const FILE = `triggers:
  by-bearer:
    webhook: { bearer: HOOK_BEARER }
    workflow: deploy
  by-signature:
    webhook: { signature: HOOK_SIGNING }
    workflow: deploy
  timed:
    webhook: { bearer: HOOK_BEARER }
    map:
      at: "{{ raw.when }}"
    workflow: deploy
  left-off:
    webhook: { bearer: HOOK_BEARER }
    workflow: deploy
  nightly:
    clock: "0 3 * * *"
    workflow: deploy
  polled:
    connector: ./tracker
    poll: 1m
    workflow: deploy
`;

const ON = ["by-bearer", "by-signature", "timed", "nightly", "polled"];
const AT = new Date("2027-01-04T10:00:30.000Z");

/** Runs the body on a fresh setup with the secrets and every trigger of ON turned on, then closes it. */
async function within(body: (s: Setup) => Promise<void>): Promise<void> {
  const s = await setup(triggersPart, FILE, AT);
  try {
    await s.secrets(`HOOK_BEARER=${BEARER}\nHOOK_SIGNING=${SIGNING}\n`);
    await s.call("POST", ["on"], { body: { project: s.project, names: ON } });
    await body(s);
  } finally {
    await s.close();
  }
}

const bearer = { authorization: `Bearer ${BEARER}` };

test("a hook refused with 404 answers the same body as an address that matches nothing, and only its log line says why", async () => {
  await within(async (s) => {
    const nothing = await s.hook([s.hash, "nope"], { headers: bearer, body: "{}" });
    assert.equal(nothing.status, 404);
    const refused = async (trigger: string) => {
      const before = (await s.log()).length;
      const answer = await s.hook([s.hash, trigger], { headers: bearer, body: "{}" });
      assert.deepEqual(answer, nothing, trigger);
      const lines = (await s.log()).slice(before);
      assert.deepEqual(
        lines.map((line) => [line.outcome, line.trigger]),
        [["refused", trigger]],
      );
      assert.match(String(lines[0]!.why), /^.+\.$/);
    };
    await refused("left-off");
    await refused("nightly");
    await refused("polled");
    await s.write(`${FILE}  broken:\n    webhook: { bearer: HOOK_BEARER }\n`);
    await refused("by-bearer");
  });
});

test("a secrets.env that cannot be read answers 503 and logs one error line that names the file, with no secret in it", { skip: process.getuid?.() === 0 ? "root reads the file whatever its mode" : false }, async () => {
  await within(async (s) => {
    const file = join(s.home, "secrets.env");
    await chmod(file, 0o000);
    try {
      const answer = await s.hook([s.hash, "by-bearer"], { headers: bearer, body: "{}" });
      assert.equal(answer.status, 503);
      assert.equal(JSON.stringify(answer.json).includes(file), false, "the sender does not learn the file");
      const lines = await s.log();
      assert.deepEqual(
        lines.map((line) => [line.outcome, line.trigger]),
        [["error", "by-bearer"]],
      );
      assert.ok(String(lines[0]!.why).includes(file), "the line names the file");
      assert.match(String(lines[0]!.why), /cannot be read/);
      assert.equal(s.engine.starts.length, 0);
    } finally {
      await chmod(file, 0o600);
    }
    const written = await readFile(join(s.home, "triggers", "log.jsonl"), "utf8");
    assert.ok(!written.includes(BEARER) && !written.includes(SIGNING), "no secret's value is in the log");
  });
});

test("a mapped at counts only as an ISO date-time with its zone, and any other text falls back to the time the request came", async () => {
  await within(async (s) => {
    const cases: [string, string][] = [
      ["2027-01-04T09:59:00Z", "2027-01-04T09:59:00.000Z"],
      ["2027-01-04T11:59:00.250+02:00", "2027-01-04T09:59:00.250Z"],
      ["12", AT.toISOString()],
      ["2027-01-04", AT.toISOString()],
      ["2027-01-04T09:59:00", AT.toISOString()],
      ["2027-02-30T09:59:00Z", AT.toISOString()],
      ["Mon, 04 Jan 2027 09:59:00 GMT", AT.toISOString()],
    ];
    for (const [index, [when, at]] of cases.entries()) {
      const answer = await s.hook([s.hash, "timed"], { headers: bearer, body: JSON.stringify({ when, n: index }) });
      assert.equal(answer.status, 202, when);
      const start = s.engine.starts[index]!;
      assert.equal((JSON.parse(start.files![0]!.text) as { at: string }).at, at, when);
    }
  });
});

test("the bearer's scheme and a signature's hex compare without regard to case, and a wrong value still fails", async () => {
  await within(async (s) => {
    const body = (n: number) => JSON.stringify({ n });
    const sign = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
    const sent: [string[], Parameters<Setup["hook"]>[1], number][] = [
      [[s.hash, "by-bearer"], { headers: { authorization: `bearer ${BEARER}` }, body: body(1) }, 202],
      [[s.hash, "by-bearer"], { headers: { authorization: `BEARER ${BEARER}` }, body: body(2) }, 202],
      [[s.hash, "by-bearer"], { headers: { authorization: `bearer ${BEARER.toUpperCase()}` }, body: body(3) }, 401],
      [[s.hash, "by-bearer"], { headers: { authorization: `bearer  ${BEARER}` }, body: body(4) }, 401],
      [[s.hash, "by-signature"], { headers: { "x-signature-256": `sha256=${sign(SIGNING, body(5)).toUpperCase()}` }, body: body(5) }, 202],
      [[s.hash, "by-signature"], { headers: { "x-signature-256": `sha256=${sign("other", body(6)).toUpperCase()}` }, body: body(6) }, 401],
      [[s.hash, "by-signature"], { headers: { "x-signature-256": `SHA256=${sign(SIGNING, body(7))}` }, body: body(7) }, 401],
    ];
    for (const [path, options, status] of sent) {
      assert.equal((await s.hook(path, options)).status, status, JSON.stringify(options!.headers));
    }
    assert.equal(s.engine.starts.length, 3);
  });
});

test("a hook refused with 400, 401 or 405 answers only its outcome, and only its log line says why", async () => {
  await within(async (s) => {
    const sent: [Parameters<Setup["hook"]>[1], number][] = [
      [{ headers: bearer, body: "{not json" }, 400],
      [{ headers: { authorization: "Bearer wrong" }, body: "{}" }, 401],
      [{ headers: bearer, method: "GET" }, 405],
    ];
    for (const [options, status] of sent) {
      const before = (await s.log()).length;
      assert.deepEqual(await s.hook([s.hash, "by-bearer"], options), { status, json: { outcome: "refused" } });
      const lines = (await s.log()).slice(before);
      assert.equal(lines.length, 1);
      assert.match(String(lines[0]!.why), /^.+\.$/);
    }
  });
});
