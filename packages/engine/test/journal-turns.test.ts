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

/** A journal where lead says to A and B in its first turn, under the message id `id`, and A's second turn delivers it. */
function said(id: string): JournalEntry[] {
  const lead = { scope: "run-1", key: "lead", label: "lead" };
  const a = { scope: "run-1", key: "A", label: "A" };
  const b = { scope: "run-1", key: "B", label: "B" };
  const say = { tool: "say", args: { to: ["A", "B"], text: "One more thing." }, session: lead, turn: 0, message: { id, to: [a, b] }, reply: { accepted: true, text: "Said to A, B." } };
  const from = { kind: "agent", session: lead };
  return [
    row(0, "lead", { toolCalls: [{ tool: "report", args: { status: "working" }, session: lead, turn: 0, reply: { accepted: true, text: "ok" } }, say] as JournalEntry["toolCalls"] }),
    row(1, "A"),
    row(2, "A", { deliveries: [{ id: `${id}/0`, from, text: "One more thing.", order: 3 }] as JournalEntry["deliveries"] }),
    row(3, "B", { deliveries: [{ id: `${id}/1`, from, text: "One more thing.", order: 4 }] as JournalEntry["deliveries"] }),
  ];
}

it("writes a say's message id as the turn and call that sent it, so two runs whose says took other ids compare equal", () => {
  const one = journalByTurn(said("4f1c-one"), "run-1");
  assert.deepEqual(one, journalByTurn(said("9a7e-two"), "run-1"));
  assert.deepEqual(
    [one["RUN A #2"]?.deliveries.map((delivery) => delivery.id), one["RUN B #1"]?.deliveries.map((delivery) => delivery.id)],
    [["RUN lead #1 call 2/0"], ["RUN lead #1 call 2/1"]],
  );
});

it("keeps a delivery's id that no say of the journal sent, so such a message tells two runs apart", () => {
  const unsent = (id: string) => said(id).filter((entry) => entry.call?.label !== "lead");
  assert.equal(journalByTurn(unsent("4f1c-one"), "run-1")["RUN A #2"]?.deliveries[0]?.id, "4f1c-one/0");
  assert.notDeepEqual(journalByTurn(unsent("4f1c-one"), "run-1"), journalByTurn(unsent("9a7e-two"), "run-1"));
});

it("keeps a row's joined calls, the calls of the person's program in the session they stepped into", () => {
  const lead = { scope: "run-1", key: "lead", label: "lead" };
  const joined = [{ tool: "report", args: { status: "done", result: "All done." }, session: lead, turn: 0, reply: { accepted: true, text: "Reported." } }] as JournalEntry["joined"];
  const rows = [row(0, "lead", { joined })];
  assert.deepEqual(journalByTurn(rows, "run-1")["RUN lead #1"]?.joined, [{ tool: "report", args: { status: "done", result: "All done." }, reply: { accepted: true, text: "Reported." } }]);
  assert.notDeepEqual(journalByTurn(rows, "run-1"), journalByTurn([row(0, "lead")], "run-1"));
});

it("with replies 'codes', keeps of each reply whether the call was accepted and its code, so a start's given-back reply equals its first", () => {
  const lead = { scope: "run-1", key: "lead", label: "lead" };
  const start = (reply: object) => [row(0, "lead", { toolCalls: [{ tool: "start", args: { name: "B", prompt: "Do B." }, session: lead, turn: 0, reply }] as JournalEntry["toolCalls"] })];
  const first = start({ accepted: true, text: "Started B.", name: "B" });
  const again = start({ accepted: true, text: "B is your helper already.", name: "B" });
  const refused = start({ accepted: false, code: "limit", text: "Your grant lets 1 helper run." });
  assert.notDeepEqual(journalByTurn(first, "run-1"), journalByTurn(again, "run-1"), "by default the reply's text counts");
  assert.deepEqual(journalByTurn(first, "run-1", { replies: "codes" }), journalByTurn(again, "run-1", { replies: "codes" }));
  assert.deepEqual(journalByTurn(refused, "run-1", { replies: "codes" })["RUN lead #1"]?.toolCalls[0]?.reply, { accepted: false, code: "limit" });
  assert.notDeepEqual(journalByTurn(first, "run-1", { replies: "codes" }), journalByTurn(refused, "run-1", { replies: "codes" }));
});
