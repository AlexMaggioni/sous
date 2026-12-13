// A trigger turned off while the deliveries of its receive are being taken takes no more of them,
// as a poll's deliveries are not (triggers design 4.2: a trigger that is off takes nothing).

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));

test("a trigger turned off during the first run request of a receive takes none of its later deliveries", async () => {
  const dir = tempFolder();
  const file = `triggers:
  hooked:
    connector: ${JSON.stringify(RECEIVER)}
    settings: ${JSON.stringify({ dir, mode: "accept" })}
    secrets: [RECEIVER_SECRET]
    workflow: build
`;
  const s = await setup(triggersPart, file, T0);
  await s.secrets("RECEIVER_SECRET=receiver-secret-1\n");
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  s.engine.answer = async (_start, index) => {
    await gate;
    return { status: 201, json: { id: `run-${index + 1}` } };
  };
  try {
    await s.call("POST", ["on"], { body: { project: s.project, names: ["hooked"] } });
    const answer = s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["one", "two", "three"] }) });
    await until(() => s.engine.starts.length === 1, "the first run request");
    await s.call("POST", ["off"], { body: { project: s.project, names: ["hooked"] } });
    open();
    const answered = await answer;
    assert.equal(s.engine.starts.length, 1);
    assert.deepEqual(answered, { status: 202, json: { deliveries: [{ id: "one", outcome: "started", run: "run-1" }] } });
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["started"]);
  } finally {
    open();
    await s.close();
  }
});
