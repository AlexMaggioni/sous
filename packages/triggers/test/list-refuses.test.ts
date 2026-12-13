// The list call refuses a trigger file that does not read (triggers design 10): a file with
// problems that names no trigger answers 400 with its problems. A missing file, or one that reads
// and names no trigger, answers an empty list. A file with problems that still names triggers
// keeps the problem on each row.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TriggerRow } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

test("list answers 400 with the file's problems when the file does not read, and an empty list when it is missing or names none", async () => {
  const s = await setup(triggersPart, "triggers: [nightly\n", new Date("2027-01-04T10:00:30.000Z"));
  try {
    const list = () => s.call("GET", [], { query: { project: s.project } });
    const refused = await list();
    assert.equal(refused.status, 400);
    const error = (refused.json as { error: string }).error;
    assert.ok(error.startsWith(`${s.project}/.sous/triggers.yaml has a problem: .sous/triggers.yaml does not read as YAML: `), error);

    await s.write("- nightly\n");
    assert.deepEqual(await list(), { status: 400, json: { error: `${s.project}/.sous/triggers.yaml has a problem: .sous/triggers.yaml must be a map with the key triggers.` } });

    await s.write("triggers: {}\n");
    assert.deepEqual(await list(), { status: 200, json: [] });
    await rm(join(s.project, ".sous", "triggers.yaml"));
    assert.deepEqual(await list(), { status: 200, json: [] });

    await s.write('triggers:\n  nightly:\n    clock: "0 3 * * *"\n    workflow: one\n  broken:\n    clock: "0 3 * * *"\n');
    const kept = await list();
    assert.equal(kept.status, 200);
    assert.deepEqual(
      (kept.json as TriggerRow[]).map((row) => [row.name, row.problem]),
      [
        ["nightly", "broken: workflow is missing, and every trigger needs one."],
        ["broken", "broken: workflow is missing, and every trigger needs one."],
      ],
    );
  } finally {
    await s.close();
  }
});
