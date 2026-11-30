// journalByTurn, the way two runs' journals compare by session and turn.

import assert from "node:assert/strict";
import { it } from "node:test";
import { journalByTurn } from "../src/testing.js";
import type { JournalEntry } from "../src/workflow-result.js";

const row = (index: number, label: string, extra: Partial<JournalEntry> = {}): JournalEntry =>
  ({ index, hash: `h-${label}`, result: `${label} ${index}`, call: { label }, ...extra }) as JournalEntry;

it("refuses an empty journal, so two runs that journaled nothing never compare equal", () => {
  assert.throws(() => journalByTurn([], "run-1"), /no rows/);
});

it("keeps the parent's scope on a child's row, with RUN in place of the run id", () => {
  const rows = [
    row(0, "lead"),
    row(1, "A", { scope: "run-1--child-A", parent: { session: { scope: "run-1", key: "lead", label: "lead" }, turn: 0 } }),
  ];
  assert.deepEqual(journalByTurn(rows, "run-1")["RUN--child-A A #1"]?.parent, { scope: "RUN", session: "lead", turn: 1 });
});
