// A connector that starts a detached child which holds its stdout. The pipe then never closes, so
// the call must settle without waiting for it: at the limit, and once the connector has exited.
// Each test kills the detached child, by its process id, when it ends.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";
import { tempFolder } from "./helpers/stand-in.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}.mjs`, import.meta.url));
const base = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };
const poll = { settings: {}, cursor: null };

/** A PID_FILE for the fixture, whose process the test kills when it ends. */
function heldChild(t: TestContext): string {
  const pidFile = join(tempFolder(), "child.pid");
  t.after(() => {
    if (!existsSync(pidFile)) return;
    try {
      process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
    } catch {
      // It has ended already.
    }
  });
  return pidFile;
}

test("at the limit the call fails even while a detached child holds stdout", { timeout: 10_000 }, async (t) => {
  const pidFile = heldChild(t);
  const started = Date.now();
  let message = "";
  try {
    await callConnector({ entry: fixture("held-hang"), name: "holder", verb: "poll", request: poll, env: { ...base, PID_FILE: pidFile }, timeoutMs: 1500 });
  } catch (error) {
    message = (error as Error).message;
  }
  assert.equal(message, "The connector holder did not answer its poll within 1.5 seconds, so sous stopped it.");
  assert.ok(Date.now() - started < 4000, `the call took ${Date.now() - started} ms`);
});

test("a connector that answers and exits is answered even while a detached child holds stdout", { timeout: 10_000 }, async (t) => {
  const pidFile = heldChild(t);
  const started = Date.now();
  const answer = await callConnector({ entry: fixture("held-answer"), name: "holder", verb: "poll", request: poll, env: { ...base, PID_FILE: pidFile }, timeoutMs: 20_000 });
  assert.deepEqual(answer, { deliveries: [], cursor: "held" });
  assert.ok(Date.now() - started < 4000, `the call took ${Date.now() - started} ms`);
});
