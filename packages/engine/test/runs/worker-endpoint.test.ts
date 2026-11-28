// The worker's MCP endpoint: a run listens for its sessions' calls, and a dry run, which calls no
// program, listens for nothing.

import assert from "node:assert/strict";
import { Server } from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createRun } from "../../src/runs/launch.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, testHome } from "../../src/testing.js";
import { dryRun } from "../../src/workflows/dry-run.js";
import { runnerFrom } from "../helpers/runners.js";

const ONE_STEP = "export const meta = { name: 'one', description: 'one step' }\nreturn await agent('write it', { label: 'writer' })";

/** The HTTP servers that started to listen, by where they asked to listen. */
let listens: unknown[] = [];
const listen = Server.prototype.listen;

beforeEach(() => {
  listens = [];
  Server.prototype.listen = function (this: Server, ...args: unknown[]) {
    listens.push(args.slice(0, 2));
    return (listen as (...a: unknown[]) => Server).apply(this, args);
  } as typeof listen;
});

afterEach(() => {
  Server.prototype.listen = listen;
});

describe("the worker's endpoint", () => {
  it("listens on 127.0.0.1 while a run's steps run", async () => {
    const { paths, projectDir } = testHome({ one: ONE_STEP });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {}, place: "folder" });
    const seen: unknown[][] = [];
    const runner = runnerFrom(() => {
      seen.push([...listens]);
      return "written";
    });
    assert.equal((await runWorker(record.runId, "start", { paths, inner: runner, pollMs: 20, log: () => {} }))?.status, "completed");
    assert.deepEqual(seen, [[[0, "127.0.0.1"]]]);
  });

  it("opens no endpoint on a dry run, which calls no program", async () => {
    const { paths, projectDir } = testHome({ one: ONE_STEP });
    const dry = await dryRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    assert.equal(dry.status, "completed", dry.reason);
    assert.equal(dry.agents.length, 1, "the dry run's step ran");
    assert.deepEqual(listens, []);
  });
});
