// A clock trigger keeps no seen ids: the minute it last fired already keeps a minute from firing
// twice, and an every-minute clock would otherwise add 43,200 ids in 30 days.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const FILE = `triggers:
  nightly:
    clock: "* * * * *"
    workflow: update-deps
`;

test("a clock trigger's state keeps the minute it fired and no seen ids", async () => {
  const s = await setup(triggersPart, FILE, new Date("2027-01-04T10:00:30.000Z"));
  try {
    await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
    for (const time of ["2027-01-04T10:01:05.000Z", "2027-01-04T10:02:05.000Z", "2027-01-04T10:02:40.000Z"]) {
      s.clock.now = new Date(time);
      await s.part.tick!();
    }
    await s.part.stop();
    assert.equal(s.engine.starts.length, 2);
    const state = JSON.parse(await readFile(join(s.home, "triggers", "state", `${s.hash}-nightly.json`), "utf8")) as Record<string, unknown>;
    assert.deepEqual(state, { seen: {}, minute: "2027-01-04T10:02:00.000Z" });
  } finally {
    await s.close();
  }
});
