// sous trigger list prints the webhook address of a connector trigger without poll (triggers
// design 4.2: "A connector without poll receives webhooks at the same address"), and none for a
// connector trigger with poll. The list reads the file only, so the connector folders need not exist.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { world } from "./helpers/world.js";

const TRIGGERS = `triggers:
  received:
    connector: ./connectors/tracker
    workflow: one
  polled:
    connector: ./connectors/tracker
    poll: 5m
    workflow: one
`;

test("trigger list prints the address of a connector trigger without poll, and none for one with poll", async (t) => {
  const w = await world(t);
  w.write(".sous/triggers.yaml", TRIGGERS);
  const ran = await w.sous("trigger", "list");
  assert.deepEqual([ran.code, ran.err], [0, ""], ran.out);
  const hash = createHash("sha256").update(w.projectDir).digest("hex").slice(0, 8);
  assert.equal(ran.out, `received  off  connector  workflow one\n  address: ${w.server()!.url}/hooks/${hash}/received\npolled  off  connector  workflow one\n`);
});
