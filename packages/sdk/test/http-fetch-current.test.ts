// The client connect gives when a server of its version already answers calls through httpFetch
// too, not the global fetch. Every cli command gets that client once the server runs.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connect } from "../src/node.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const VERSION = (JSON.parse(readFileSync(resolve(HELPERS, "../../package.json"), "utf8")) as { version: string }).version;

test("the client of a second connect, to the server that runs, calls through httpFetch, not the global fetch", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sous-http-fetch-current-"));
  const command = [process.execPath, join(HELPERS, "fake-server.mjs"), VERSION, "0"];
  await connect({ home, command });
  const pid = JSON.parse(readFileSync(join(home, "server.json"), "utf8")).pid as number;
  t.after(() => process.kill(pid, "SIGTERM"));
  const second = await connect({ home, command });
  assert.equal(JSON.parse(readFileSync(join(home, "server.json"), "utf8")).pid, pid, "the second connect found the server that runs");
  t.mock.method(globalThis, "fetch", () => Promise.reject(new Error("The global fetch was called.")));
  assert.equal((await second.health()).pid, pid);
});
