// The list gives a connector trigger without poll its webhook address (triggers design 4.2: "A
// connector without poll receives webhooks at the same address"), as it gives the generic
// webhook's. A connector trigger with poll and a clock take no webhook, so they have none. The
// file reader does not read the connector, and the hook hands a webhook of any connector trigger
// without poll to its connector's receive, so one whose connector has no receive verb has the
// address too: its sender meets the 503 the hook answers there.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { TriggerRow } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));
const POLL_ONLY = fileURLToPath(new URL("./fixtures/poll-only", import.meta.url));

const FILE = `triggers:
  received:
    connector: ${JSON.stringify(RECEIVER)}
    workflow: build
  polled:
    connector: ${JSON.stringify(RECEIVER)}
    poll: 5m
    workflow: build
  no-receive:
    connector: ${JSON.stringify(POLL_ONLY)}
    workflow: build
  hooked:
    webhook: { bearer: HOOK_TOKEN }
    workflow: build
  nightly:
    clock: "0 3 * * *"
    workflow: build
`;

test("the list gives a connector trigger without poll its webhook address, and none to one with poll or a clock", async () => {
  const s = await setup(triggersPart, FILE, new Date("2027-01-04T10:00:30.000Z"));
  try {
    const listed = await s.call("GET", [], { query: { project: s.project } });
    assert.equal(listed.status, 200, JSON.stringify(listed.json));
    const addresses = Object.fromEntries((listed.json as TriggerRow[]).map((row) => [row.name, row.address]));
    assert.deepEqual(addresses, {
      received: `${s.engine.url}/hooks/${s.hash}/received`,
      polled: undefined,
      "no-receive": `${s.engine.url}/hooks/${s.hash}/no-receive`,
      hooked: `${s.engine.url}/hooks/${s.hash}/hooked`,
      nightly: undefined,
    });
  } finally {
    await s.close();
  }
});
