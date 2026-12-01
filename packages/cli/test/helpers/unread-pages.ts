// What the run page shows of the messages to the session "lead" while a run holds on its step
// "wait" and after, for the serve tests of messages no turn read. The runs are real, on the fake
// programs.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { listRecords, loadRecord } from "@sous-run/engine";
import { stepDetail } from "../../src/serve/runs.js";
import type { fakeWorld } from "./fake-world.js";
import { storedMessages } from "./lead-and-helpers.js";

type World = ReturnType<typeof fakeWorld>;

export const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
export const working = { tool: "report", args: { status: "working" } };
export const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or helper with this label. */
export const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });
/** The step "wait" holds until the file "go" exists, so the page is read while the run goes on. */
export const HOLD = { match: "^Hold on", hold: "go", calls: [done("Held.")], answer: "Held." };

/** Poll a read until it holds, or 30 seconds pass. */
export async function until(ready: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i++) {
    try {
      if (ready()) return;
    } catch {
      // The step is not in the run's log yet.
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Run `workflow` in the background, give its id once its step "wait" holds. */
export async function holding(world: World, workflow: string): Promise<string> {
  const run = await world.sous("run", workflow, "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  const runId = listRecords(world.paths)[0]!.runId;
  await until(() => stepDetail(world.paths, runId, "wait").status === "running", "the step wait to hold");
  return runId;
}

/** Let "wait" go and give the run's end. */
export async function release(world: World, runId: string): Promise<void> {
  writeFileSync(join(world.dir, "go"), "");
  await until(() => loadRecord(world.paths, runId)?.pid === undefined, "the worker to end");
}

/** The ids of what the lead's call shows read, unread and waiting. */
export const shown = (world: World, runId: string, call?: number) => {
  const step = stepDetail(world.paths, runId, "lead", call);
  return { status: step.status, read: step.deliveries?.map((one) => one.id), unread: step.unread?.map((one) => one.id), waiting: step.waiting?.map((one) => one.id) };
};

/** The id of the one stored message whose sender has this label. */
export const storedFrom = (world: World, runId: string, label: string) => {
  const found = storedMessages(world.paths.records, runId).filter((one) => one.from.kind !== "person" && one.from.session.label === label);
  assert.equal(found.length, 1, JSON.stringify(found));
  return found[0]!.id;
};
