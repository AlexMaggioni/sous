// A worker that starts again with child lines that have no end (DESIGN "Children", "Resume and
// replay"). It launches a child when the parent's row that started it settles, the row whose start
// call names it, and never by the line's `turn`, since a turn that runs again can take another
// index. A line written with no setup launches with the grant a child has by default, cut down to
// its parent's: the parent's last grant this worker saw, else none to start runs with.
//
// The driver runs alone here, on a store of child lines in a folder of its own, with a launcher
// that only notes the children it launched.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { ChildLine, RecordedCall, SessionRef } from "../src/protocol/calls.js";
import { childRef } from "../src/protocol/children.js";
import { defaultGrant } from "../src/protocol/reach.js";
import { openChildStore } from "../src/runs/persistence/child-lines.js";
import { createChildDriver } from "../src/turns/children.js";

const base = mkdtempSync(join(tmpdir(), "sous-relaunch-"));
after(() => rmSync(base, { recursive: true, force: true }));

const lead: SessionRef = { scope: "run", key: "lead", label: "lead" };
const lineOf = (name: string, turn: number): ChildLine => ({ name, parent: lead, turn, prompt: `Do ${name}.`, model: "claude/haiku" });
/** The accepted start of `name`, as the lead's row records it. */
const started = (name: string, turn: number): RecordedCall => ({ tool: "start", args: { name, prompt: `Do ${name}.` }, session: lead, turn, reply: { accepted: true, text: "Started." } });

let n = 0;
/** A driver on a store that holds these lines, written with no setup, and the names it launched. */
function driverWith(lines: ChildLine[]) {
  const store = openChildStore(join(base, `children-${++n}.jsonl`));
  for (const line of lines) store.write(line);
  const driver = createChildDriver({ store });
  const launched: string[] = [];
  driver.scope("run", () => false).attach(async (child) => {
    launched.push(child.name);
    return new Promise(() => {});
  });
  return { driver, launched };
}

describe("a resumed worker's child lines", () => {
  it("launch when the parent's row that started them settles, whatever index that row takes", () => {
    // A started in the lead's turn at index 0 and B in its turn at index 4. The resumed worker
    // replays the first turn at index 5.
    const { driver, launched } = driverWith([lineOf("A", 0), lineOf("B", 4)]);
    driver.settled("run", 5, { session: { key: "lead" }, toolCalls: [started("A", 5)] });
    assert.deepEqual(launched, ["A"], "B waits for the row that started it");
    driver.settled("run", 6, { session: { key: "lead" }, toolCalls: [started("B", 6)] });
    assert.deepEqual(launched, ["A", "B"], "B launches with the row that started it");
  });

  it("written with no setup, launch with a grant cut down to the parent's", () => {
    const { driver, launched } = driverWith([lineOf("A", 0), lineOf("B", 1)]);
    // The lead's grant, as its step asked for it: it may start only the workflow "fix".
    driver.grantFor({ ...defaultGrant(lead), run: ["fix"] });
    driver.settled("run", 0, { session: { key: "lead" }, toolCalls: [started("A", 0)] });
    assert.deepEqual(launched, ["A"]);
    const a = driver.grantFor(defaultGrant(childRef("run", "A")));
    assert.deepEqual([a.run, a.start, a.parent], [["fix"], false, lead], "A may start what the lead may, and no child");

    const other = driverWith([{ ...lineOf("C", 0), parent: { scope: "run", key: "other", label: "other" } }]);
    other.driver.settled("run", 0, { session: { key: "other" }, toolCalls: [{ ...started("C", 0), session: { scope: "run", key: "other", label: "other" } }] });
    assert.deepEqual(other.launched, ["C"]);
    const c = other.driver.grantFor(defaultGrant(childRef("run", "C")));
    assert.deepEqual([c.run, c.start], [false, false], "a parent whose grant this worker never saw gives none");
  });
});
