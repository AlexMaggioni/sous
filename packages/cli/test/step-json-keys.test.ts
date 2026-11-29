import assert from "node:assert/strict";
import { it } from "node:test";
import { PERSON, createRun, plantState, testHome } from "@sous-run/engine/testing";
import { sous } from "./sous.js";

// The keys of `sous step --json` for an ended agent step, as docs/guide.md lists them, with the
// times and tokens an ended step has, and notes and next. A step whose run saved its journal row
// prints no more.

const ONE = `export const meta = { name: 'one', description: 'one step', place: 'none' }
return await agent('go', { label: 'impl' })`;

it("sous step --json prints the same keys for a step whose run saved its journal row", async () => {
  const { paths, projectDir } = testHome({ one: ONE });
  const at = new Date().toISOString();
  const runId = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
  const agents = [{ id: 1, label: "impl", prompt: "go", status: "done", model: "haiku", result: "ok", callIndex: 0, startedAt: at, endedAt: at, tokens: 10 }];
  const journal = [{ index: 0, hash: "h0", result: "ok", kind: "agent" }];
  plantState(paths, { runId, workflowName: "one", script: ONE, status: "completed", result: "ok", phases: [], agents: agents as never, journal: journal as never, logs: [], startedAt: at, updatedAt: at, completedAt: at });
  const printed = await sous(paths, ["step", runId, "impl", "--json"]);
  assert.equal(printed.code, 0, printed.out);
  const keys = Object.keys(JSON.parse(printed.out) as object).sort();
  assert.deepEqual(keys, ["activity", "call", "calls", "endedAt", "kind", "model", "next", "notes", "prompt", "result", "runId", "scope", "seconds", "startedAt", "status", "step", "tokens"]);
});
