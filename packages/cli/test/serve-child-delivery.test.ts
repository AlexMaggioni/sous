// What sous serve gives the page of a child's delivery (DESIGN "Children"): a helper's done result
// goes to its parent's queue, the parent's next turn reads it, and that turn's call lists it with
// the child as its sender, what it reported and its result. The run is real, on the fake programs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";
import { storedMessages } from "./helpers/lead-and-helpers.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

const RULES = [
  by("lead", { match: "^Start one helper", calls: [{ tool: "start", args: { name: "fix-add", prompt: "Fix add in calc.js." } }, working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("Add fixed.")], answer: "Add fixed." }),
  by("fix-add", { calls: [done("Fixed add.")], answer: "Fixed add." }),
];

const HELPER = `export const meta = { name: 'helper', description: 'A lead and one helper', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 1, model: 'haiku' } } })
return await lead.send("Start one helper named fix-add.")`;

describe("sous serve's delivery of a child's result", () => {
  it("gives the parent's turn that read it the child's result with the child as its sender", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow("helper", HELPER);
    const run = await world.sous("run", "helper", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;

    const stored = storedMessages(world.paths.records, runId);
    assert.equal(stored.length, 1, JSON.stringify(stored));
    const [message] = stored;
    assert.deepEqual([message!.to.label, message!.from.kind], ["lead", "child"]);
    assert.equal(stepDetail(world.paths, runId, "lead", 1).deliveries, undefined);
    const second = stepDetail(world.paths, runId, "lead", 2);
    assert.deepEqual(second.deliveries, [{ id: message!.id, from: { kind: "child", session: "fix-add", event: "done" }, text: message!.text, result: "Fixed add." }]);
    assert.equal(second.unread, undefined, "a message a turn read shows on that turn alone");
  });
});
