// A child that asks the person and then ends (DESIGN "Children"): its question is withdrawn before
// its end line is written. A reader that sees the end line, such as `sous show` or a test that
// polls the child lines, then never finds the question still in the inbox. A stop of the child
// alone and the end of its parent's step both end it.
//
// The driver runs alone here, on a store of child lines in a folder of its own, with a launcher
// whose children work until they are stopped. The store notes, as each end line is written, whether the child's
// question was withdrawn by then.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { ChildLine, SessionRef } from "../src/protocol/calls.js";
import { childRef } from "../src/protocol/children.js";
import { defaultGrant } from "../src/protocol/reach.js";
import { openChildStore } from "../src/runs/persistence/child-lines.js";
import { createChildDriver } from "../src/turns/children.js";

const base = mkdtempSync(join(tmpdir(), "sous-withdraw-order-"));
after(() => rmSync(base, { recursive: true, force: true }));

const lead: SessionRef = { scope: "run", key: "lead", label: "lead" };
const lineOf = (name: string): ChildLine => ({ name, parent: lead, turn: 0, prompt: `Do ${name}.`, model: "claude/haiku" });

let n = 0;
/** A driver whose child `name` runs and asks, and the end lines its store wrote, each with
 *  whether the child's question was withdrawn when the line was written. */
function askingChild(name: string) {
  const real = openChildStore(join(base, `children-${++n}.jsonl`));
  const ends: Array<{ name: string; how: string; withdrawn: boolean | undefined }> = [];
  let withdrawn: AbortSignal | undefined;
  const store = { ...real, ended: (child: string, how: Parameters<typeof real.ended>[1]) => (ends.push({ name: child, how, withdrawn: withdrawn?.aborted }), real.ended(child, how)) };
  const driver = createChildDriver({ store });
  const scope = driver.scope("run", () => false);
  // A child's turn runs until it is stopped, as a program that works does.
  scope.attach((child) => {
    const signal = driver.childOf({ runId: "run", sessionKey: child.key })!.signal;
    return new Promise((_, stop) => signal.addEventListener("abort", () => stop(new Error("stopped")), { once: true }));
  });
  driver.start(lineOf(name), defaultGrant(childRef("run", name)), {});
  // The signal the child's question carries, as its step asks the person.
  withdrawn = scope.of(childRef("run", name).key).signals()?.withdrawn;
  assert.ok(withdrawn, "the running child's question has a signal");
  assert.equal(withdrawn.aborted, false, "the question stands while the child runs");
  return { driver, scope, ends };
}

describe("a child's question and its end line", () => {
  it("sous stop --step on the child withdraws its question before its line ends with stopped", () => {
    const { driver, ends } = askingChild("asker");
    assert.equal(driver.stop("run", "asker"), true);
    assert.deepEqual(ends, [{ name: "asker", how: "stopped", withdrawn: true }]);
  });

  it("the end of its parent's step withdraws its question before its line ends with parent_ended", async () => {
    const { scope, ends } = askingChild("asker");
    await scope.of("lead").end();
    assert.deepEqual(ends, [{ name: "asker", how: "parent_ended", withdrawn: true }]);
  });
});
