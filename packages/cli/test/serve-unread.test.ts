// What sous serve gives the page of a message that no turn read (DESIGN "Children"): a child's
// result that came after its parent's done report is stored and reaches nobody. The page shows it
// on the receiving session's last call, with its sender, in the order the store keeps it. A
// message a turn read shows on that turn's call alone. The run is real, on the fake programs: the
// lead starts two helpers, reads fix-add's result, lets fix-subtract go on, and reports done
// before fix-subtract does.

import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";
import { storedMessages } from "./helpers/lead-and-helpers.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** fix-subtract holds until the lead's second turn writes the file "release", so its result comes
 *  after the lead's done report. */
const rules = (release: string) => [
  by("lead", { match: "^Start one helper", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], answer: "Working." }),
  by("lead", { match: "new messages", run: `touch '${release}'`, calls: [done("Add fixed, subtract goes on.")], answer: "Done." }),
  by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }),
  by("fix-subtract", { hold: "release", calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
];

const HELPERS = `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send("Start one helper named fix-add and one named fix-subtract.")`;

describe("sous serve's messages no turn read", () => {
  it("gives the lead's last call the child's result that came after its done report, and each read message on its own call alone", async (t) => {
    const world = fakeWorld(t, { rules: [] });
    world.rules(rules(join(world.dir, "release")));
    world.workflow("helpers", HELPERS);
    const run = await world.sous("run", "helpers", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;

    const toLead = storedMessages(world.paths.records, runId).filter((message) => message.to.label === "lead");
    const [first, second] = [stepDetail(world.paths, runId, "lead", 1), stepDetail(world.paths, runId, "lead", 2)];
    assert.equal(second.calls, 2, "the lead ran two turns");
    const read = new Set([...(first.deliveries ?? []), ...(second.deliveries ?? [])].map((message) => message.id));
    const unread = toLead.filter((message) => !read.has(message.id));
    assert.deepEqual(
      unread.map((message) => message.from.kind === "person" ? "person" : `${message.from.session.label} ${message.from.event}`),
      ["fix-subtract done"],
      "the store holds fix-subtract's result, which no turn of the lead read",
    );

    const page = (message: (typeof toLead)[number]) => {
      const { id, from, text, result } = message as typeof message & { result?: unknown };
      return { id, from: from.kind === "person" ? from : { kind: from.kind, session: from.session.label, ...(from.event ? { event: from.event } : {}) }, text, ...(result === undefined ? {} : { result }) };
    };
    assert.deepEqual(second.unread, unread.map(page));
    assert.equal(second.waiting, undefined, "the lead's step has ended, so no turn can read it and nothing waits for one");
    assert.equal(first.unread, undefined, "only the session's last call shows what no turn read");
    for (const helper of ["fix-add", "fix-subtract"]) assert.equal(stepDetail(world.paths, runId, helper).unread, undefined, `${helper} has no message no turn read`);
  });
});
