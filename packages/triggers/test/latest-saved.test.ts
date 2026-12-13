// test and fire with no delivery named take the trigger's latest saved delivery, for a trigger
// that is not a clock (triggers design 4.6).

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import type { TriggerTest } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const FILE = `triggers:
  deploy-hook:
    webhook: { bearer: HOOK_TOKEN }
    workflow: smoke-test
    inputs:
      service: "{{ raw.service }}"
`;

const AT = new Date("2027-01-04T10:00:30.000Z");

const deploy = (id: string, service: string): Delivery => ({ id, source: "webhook", kind: "webhook", at: "2027-01-04T09:00:00.000Z", raw: { service } });

test("test and fire take the latest saved delivery of a webhook trigger", async () => {
  const s = await setup(triggersPart, FILE, AT);
  try {
    await mkdir(join(s.home, "triggers", "saved"), { recursive: true });
    const saved = [deploy("d-1", "api"), deploy("d-2", "web")];
    await writeFile(join(s.home, "triggers", "saved", `${s.hash}-deploy-hook.jsonl`), saved.map((one) => `${JSON.stringify(one)}\n`).join(""));
    const tested = await s.call("POST", ["test"], { body: { project: s.project, name: "deploy-hook" } });
    assert.equal(tested.status, 200);
    assert.deepEqual((tested.json as TriggerTest).delivery, saved[1]);
    assert.deepEqual((tested.json as TriggerTest).inputs, { service: "web" });
    const fired = await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook" } });
    assert.equal(fired.status, 200);
    assert.equal(s.engine.starts[0]!.tags!["sous.delivery"], `d-2~fire-${AT.getTime()}`);
  } finally {
    await s.close();
  }
});
