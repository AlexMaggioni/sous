// A say to several recipients is one entry per recipient in the run's message store, each written
// durably on its own. A worker that dies between two of them leaves the say torn: the first
// recipient's entry is on disk and the next is not. The resumed worker replays the say, and the
// store writes each entry it lacks, once, so no recipient loses the message.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { after, it } from "node:test";
import { onCrashPoint } from "../src/crash-points.js";
import type { SessionRef } from "../src/protocol/calls.js";
import type { SentMessage } from "../src/protocol/queue.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import { messageFile } from "../src/runs/store.js";
import { setup } from "./runs/fixture.js";

const runId = "mx1aaaaa-torn01";
const LEAD: SessionRef = { scope: runId, key: "lead", label: "lead" };
const A: SessionRef = { scope: runId, key: "A", label: "A" };
const B: SessionRef = { scope: runId, key: "B", label: "B" };
const SAY: SentMessage = { id: "say-1", from: { kind: "agent", session: LEAD }, to: [A, B], text: "Check divide." };

after(() => onCrashPoint(undefined));

/** The entries on disk, by id and order, in the order they were written. */
const onDisk = (file: string) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: string; order: number })
        .map(({ id, order }) => ({ id, order }))
    : [];

it("a say torn by the worker's death between its recipients' entries stores each missing entry on replay, and none twice", () => {
  const { paths } = setup({});
  const file = messageFile(paths, runId);
  // The worker dies once A's entry is written, before B's.
  onCrashPoint((name, detail) => {
    if (name === "store" && detail.label === "A") throw new Error("the worker died");
  });
  assert.throws(() => openMessageStore(file).append(SAY), /the worker died/);
  onCrashPoint(undefined);
  assert.deepEqual(onDisk(file), [{ id: "say-1/0", order: 0 }], "the say is torn: A's entry alone is on disk");

  // The resumed worker opens the store again and replays the say.
  const resumed = openMessageStore(file);
  const stored = resumed.append(SAY);
  assert.deepEqual(
    stored.map(({ id, to, order }) => ({ id, to: to.label, order })),
    [
      { id: "say-1/0", to: "A", order: 0 },
      { id: "say-1/1", to: "B", order: 1 },
    ],
    "each recipient's entry comes back, A's as it was stored",
  );
  assert.deepEqual(onDisk(file), [
    { id: "say-1/0", order: 0 },
    { id: "say-1/1", order: 1 },
  ]);
  assert.deepEqual(
    resumed.undelivered(B).map((one) => one.text),
    ["Check divide."],
    "B gets the message",
  );

  // A later replay stores nothing more.
  assert.deepEqual(resumed.append(SAY), stored);
  assert.deepEqual(onDisk(file).map((one) => one.id), ["say-1/0", "say-1/1"], "no entry is stored twice");
});
