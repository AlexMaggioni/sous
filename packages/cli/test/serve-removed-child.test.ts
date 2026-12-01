import assert from "node:assert/strict";
import { it } from "node:test";
import { removeRun } from "@sous-run/engine";
import { PERSON, createRun, plantState, testHome } from "@sous-run/engine/testing";
import type { LiveEvent } from "@sous-run/view";
import { LiveFeed } from "../src/serve/live.js";
import { waitFor } from "./sous.js";

// A child run that was there before the page opened and never changed since: removing it must
// change its parent's page too, or that page keeps listing a run that is gone.

const ONE = `export const meta = { name: 'one', description: 'one step', place: 'none' }
return await agent('go', { label: 'impl' })`;

it("removing a child run that never changed while the page was open reads its parent's page again", async (t) => {
  const { paths, projectDir } = testHome({ one: ONE });
  const at = new Date().toISOString();
  const parent = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
  const child = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {}, startedByRun: parent, startedBySession: { scope: parent, key: "lead", label: "lead" } }).runId;
  for (const runId of [parent, child]) plantState(paths, { runId, workflowName: "one", script: ONE, status: "completed", result: "ok", phases: [], agents: [], logs: [], startedAt: at, updatedAt: at, completedAt: at });
  const feed = new LiveFeed(paths, { workflows: () => "", catalog: () => "" }, { pollMs: 20 });
  t.after(() => feed.close());
  const events: LiveEvent[] = [];
  feed.add({ send: (event) => events.push(event), ping: () => {} });
  removeRun(paths, child, PERSON);
  const changed = () => events.find((event): event is Extract<LiveEvent, { type: "changed" }> => event.type === "changed" && event.runs.includes(child));
  await waitFor(() => changed() !== undefined, "a change that names the removed child run");
  assert.ok(changed()!.runs.includes(parent), `the change names the parent too: ${JSON.stringify(changed())}`);
});
