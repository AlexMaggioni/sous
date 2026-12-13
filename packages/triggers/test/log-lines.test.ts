// The delivery log (triggers design 11): a line a crash cut short loses no other line, GET
// /triggers/log gives at most 500 lines, and it reads the runs' statuses a few at a time.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TriggerLogLine, TriggerLogView } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const FILE = `triggers:
  deploy-hook:
    webhook: { bearer: HOOK_TOKEN }
    workflow: smoke-test
`;

const AT = new Date("2027-01-04T10:00:30.000Z");

/** A log line of the deploy hook, for the delivery `id`, with a run when one is named. */
const lineOf = (project: string, id: string, run?: string): TriggerLogLine => ({
  at: AT.toISOString(),
  project,
  trigger: "deploy-hook",
  outcome: run ? "started" : "filtered",
  delivery: id,
  ...(run ? { run } : { why: "when raw.environment does not hold." }),
});

test("a line a crash cut short loses only itself, and the next line starts on its own", async () => {
  const s = await setup(triggersPart, FILE, AT);
  try {
    const kept = lineOf(s.project, "d-1");
    await mkdir(join(s.home, "triggers"), { recursive: true });
    await writeFile(join(s.home, "triggers", "log.jsonl"), `${JSON.stringify(kept)}\n{"at":"2027-01-04T10:0`);
    const delivery = { id: "d-2", source: "webhook", kind: "webhook", at: AT.toISOString(), raw: {} };
    const fired = await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery } });
    assert.equal(fired.status, 200);
    const lines = (await s.call("GET", ["log"], { query: { project: s.project } })).json as TriggerLogView[];
    assert.deepEqual(
      lines.map((line) => line.delivery),
      ["d-1", `d-2~fire-${AT.getTime()}`],
    );
  } finally {
    await s.close();
  }
});

test("the log gives at most 500 lines, the newest", async () => {
  const s = await setup(triggersPart, FILE, AT);
  try {
    const lines = Array.from({ length: 600 }, (_, index) => lineOf(s.project, `d-${index + 1}`));
    await mkdir(join(s.home, "triggers"), { recursive: true });
    await writeFile(join(s.home, "triggers", "log.jsonl"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    const answer = await s.call("GET", ["log"], { query: { limit: "1000" } });
    assert.equal(answer.status, 200);
    const shown = answer.json as TriggerLogView[];
    assert.equal(shown.length, 500);
    assert.equal(shown[0]!.delivery, "d-101");
    assert.equal(shown.at(-1)!.delivery, "d-600");
  } finally {
    await s.close();
  }
});

test("the log reads the runs' statuses a few at a time", async () => {
  const s = await setup(triggersPart, FILE, AT);
  try {
    const lines = Array.from({ length: 30 }, (_, index) => lineOf(s.project, `d-${index + 1}`, `run-${index + 1}`));
    for (const line of lines) s.engine.statuses.set(line.run!, "done");
    await mkdir(join(s.home, "triggers"), { recursive: true });
    await writeFile(join(s.home, "triggers", "log.jsonl"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    let open = 0;
    let most = 0;
    s.engine.beforeStatus = async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((done) => setTimeout(done, 10));
      open -= 1;
    };
    const shown = (await s.call("GET", ["log"], { query: { project: s.project } })).json as TriggerLogView[];
    assert.deepEqual(
      shown.map((line) => line.status),
      lines.map(() => "done"),
    );
    assert.ok(most <= 8, `at most 8 reads at once, not ${most}`);
  } finally {
    await s.close();
  }
});
