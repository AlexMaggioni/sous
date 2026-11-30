// When sous serve calls a stored message that no turn read "read by no turn" (DESIGN "Children"):
// only when no turn can read it any more. That is once the run is over, with no worker and an end
// status, or for a child's message its parent had not read when its step ended, here after a done
// report, which no later send reads. Any other such message waits for a turn, whatever its
// recipient's step status: a session handle's next send reads it. The runs are real, on the fake
// programs.

import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { fakeWorld } from "./helpers/fake-world.js";
import { by, done, HOLD, holding, release, shown, start, storedFrom, working } from "./helpers/unread-pages.js";

const SAY = { tool: "say", args: { to: ["lead"], text: "Look at add." } };

describe("sous serve's messages no turn can read any more", () => {
  it("shows a message to a handle whose send reported done as waiting, and the next send reads it", async (t) => {
    const world = fakeWorld(t, {
      rules: [by("lead", { match: "^First", calls: [done("One.")], answer: "One." }), by("lead", { match: "Second", calls: [done("Two.")], answer: "Two." }), by("reviewer", { calls: [SAY, done("Said.")], answer: "Said." }), HOLD],
    });
    world.workflow(
      "between",
      `export const meta = { name: 'between', description: 'A say between two sends', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku' })
const reviewer = session({ label: 'reviewer', model: 'claude/haiku', can: { say: [lead] } })
await lead.send("First.")
await reviewer.send("Review.")
await agent("Hold on.", { label: 'wait', model: 'claude/haiku' })
return await lead.send("Second.")`,
    );
    const runId = await holding(world, "between");
    const said = storedFrom(world, runId, "reviewer");
    assert.deepEqual(shown(world, runId), { status: "done", read: undefined, unread: undefined, waiting: [said] }, "the lead's next send may read it");

    await release(world, runId);
    assert.deepEqual(shown(world, runId), { status: "done", read: [said], unread: undefined, waiting: undefined }, "the next send read it");
  });

  // A send that runs until done follows a silent turn with the status question or a NO_REPORT
  // failure, so this send ends silent, then reports after the question.
  it("shows a message to a handle whose send had a silent turn as waiting while the run goes on", async (t) => {
    const world = fakeWorld(t, {
      rules: [
        by("lead", { match: "with your status", calls: [done("One.")], answer: "One.", hooks: false }),
        by("lead", { match: "^First", calls: [], answer: "I looked.", hooks: false }),
        by("lead", { match: "Second", calls: [done("Two.")], answer: "Two." }),
        by("reviewer", { calls: [SAY, done("Said.")], answer: "Said." }),
        HOLD,
      ],
    });
    world.workflow(
      "quiet",
      `export const meta = { name: 'quiet', description: 'A say after a silent turn', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku' })
const reviewer = session({ label: 'reviewer', model: 'claude/haiku', can: { say: [lead] } })
await lead.send("First.")
await reviewer.send("Review.")
await agent("Hold on.", { label: 'wait', model: 'claude/haiku' })
return await lead.send("Second.")`,
    );
    const runId = await holding(world, "quiet");
    const said = storedFrom(world, runId, "reviewer");
    assert.equal(shown(world, runId, 1).status, "silent", "the send's first turn ended silent");
    assert.deepEqual(shown(world, runId), { status: "done", read: undefined, unread: undefined, waiting: [said] }, "the lead's next send may read it");

    await release(world, runId);
    assert.deepEqual(shown(world, runId).read, [said], "the next send read it");
  });

  it("shows a message to a session whose last call failed as read by no turn once the run is over", async (t) => {
    const world = fakeWorld(t, {
      rules: [
        { match: "^Stop hook feedback", calls: [{ tool: "report", args: { status: "bogus" } }], answer: "I will not." },
        by("lead", { match: "^First", calls: [done("One.")], answer: "One." }),
        by("lead", { match: "Second", calls: [], answer: "I looked." }),
        by("reviewer", { calls: [SAY, done("Said.")], answer: "Said." }),
      ],
    });
    world.workflow(
      "failend",
      `export const meta = { name: 'failend', description: 'A say after a failed send', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku' })
const reviewer = session({ label: 'reviewer', model: 'claude/haiku', can: { say: [lead] } })
await lead.send("First.")
let code
try { await lead.send("Second.", { maxRepairs: 1 }) } catch (error) { code = error.code }
await reviewer.send("Review.")
return code`,
    );
    const run = await world.sous("run", "failend", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;
    const said = storedFrom(world, runId, "reviewer");
    assert.deepEqual(shown(world, runId), { status: "failed", read: undefined, unread: [said], waiting: undefined }, "the run is over, so no turn can read it");
  });

  it("shows a child's result that came after its parent's step reported done as read by no turn while the run goes on, and after", async (t) => {
    const world = fakeWorld(t, { rules: [] });
    const lead = join(world.dir, "lead-done");
    world.rules([
      by("lead", { match: "^Start one helper", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], answer: "Working." }),
      by("lead", { match: "new messages", run: `touch '${lead}'`, calls: [done("Add fixed, subtract goes on.")], answer: "Done." }),
      by("lead", { match: "Check again", calls: [done("Checked.")], answer: "Checked." }),
      HOLD,
      by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }),
      by("fix-subtract", { hold: "lead-done", calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
    ]);
    world.workflow(
      "late",
      `export const meta = { name: 'late', description: 'A late child result, then a second send', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
await lead.send("Start one helper named fix-add and one named fix-subtract.")
await agent("Hold on.", { label: 'wait', model: 'claude/haiku' })
return await lead.send("Check again.")`,
    );
    const runId = await holding(world, "late");
    const late = storedFrom(world, runId, "fix-subtract");
    assert.deepEqual([shown(world, runId).unread, shown(world, runId).waiting], [[late], undefined], "no later send reads a late child result");

    await release(world, runId);
    const end = shown(world, runId);
    assert.deepEqual([end.read, end.unread, end.waiting], [undefined, [late], undefined]);
  });
});
