// When a child's result is late on sous serve's page: the engine leaves a child's message its parent
// had not read to nobody once the parent's step ends without halting, whatever the step's last
// report (DESIGN "Children"). The page says so as soon as the step ends, not only after a done
// report: a send with until "turn" whose last report is working, and a send that failed, leave the
// helper's result read by no turn while the run goes on, and the next send never reads it. The
// runs are real, on the fake programs.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";
import { by, done, HOLD, holding, release, shown, start, storedFrom, until, working } from "./helpers/unread-pages.js";

const workflow = (first: string) => `export const meta = { name: 'ended', description: 'A helper outlives the send that started it', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
${first}
await agent("Hold on.", { label: 'wait', model: 'claude/haiku' })
return await lead.send("Check again.")`;

type World = ReturnType<typeof fakeWorld>;

/** Each case: how the lead's first send goes, and the helper whose result it leaves unread. */
const CASES = [
  {
    name: "a send with until turn whose last report is working",
    first: `await lead.send("Start the helpers.", { until: "turn" })`,
    late: "fix-add",
    rules: () => [by("lead", { match: "^Start the helpers", calls: [start("fix-add", "Fix add."), working], answer: "Working." }), by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." })],
  },
  {
    // A failed send waits for no helper, so the lead's second turn waits until fix-subtract's
    // result is stored, then makes no report: the send fails NO_REPORT with that result unread.
    name: "a send that failed",
    first: `try { await lead.send("Start the helpers.", { maxRepairs: 0 }) } catch {}`,
    late: "fix-subtract",
    rules: (world: World) => [
      by("lead", { match: "^Start the helpers", calls: [start("fix-add", "Fix add."), start("fix-subtract", "Fix subtract."), working], answer: "Working." }),
      by("lead", { match: "new messages", run: `touch '${join(world.dir, "looking")}'; until grep -qs fix-subtract '${world.paths.records}'/*.messages.jsonl; do sleep 0.05; done`, calls: [], answer: "I looked." }),
      by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }),
      by("fix-subtract", { hold: "looking", calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
    ],
  },
];

describe("sous serve's late child results", () => {
  for (const { name, first, late: helper, rules } of CASES) {
    it(`shows a helper's result as read by no turn once ${name} ended, while the run goes on and after`, async (t) => {
      const world = fakeWorld(t, { rules: [] });
      world.rules([...rules(world), by("lead", { match: "Check again", calls: [done("Checked.")], answer: "Checked." }), HOLD]);
      world.workflow("ended", workflow(first));
      const runId = await holding(world, "ended");
      const late = storedFrom(world, runId, helper);
      assert.equal(stepDetail(world.paths, runId, "wait").status, "running", "the run goes on");
      const mid = shown(world, runId);
      assert.deepEqual([mid.unread, mid.waiting], [[late], undefined], "the send that started the helper ended, so no turn reads its result");

      await release(world, runId);
      const end = shown(world, runId);
      assert.deepEqual([end.read, end.unread, end.waiting], [undefined, [late], undefined], "the next send did not read it");
    });
  }

  // A helper that failed has ended, so the end of its parent's step writes no line for it. The
  // parent's next send shows that end.
  it("shows a failed helper's message as read by no turn once its parent's next send started", async (t) => {
    const world = fakeWorld(t, { rules: [] });
    world.rules([
      by("lead", { match: "^Start the helpers", calls: [start("fix-add", "Fix add."), working], answer: "Working." }),
      by("lead", { match: "Check again", hold: "again", calls: [done("Checked.")], answer: "Checked." }),
      by("fix-add", { calls: [], answer: "I looked.", hooks: false }),
      HOLD,
    ]);
    world.workflow("ended", workflow(`await lead.send("Start the helpers.", { until: "turn" })`));
    const runId = await holding(world, "ended");
    const failed = storedFrom(world, runId, "fix-add");
    writeFileSync(join(world.dir, "go"), "");
    // The run's saved state has the next send's call a little after its log does.
    await until(() => shown(world, runId).unread?.[0] === failed, "the lead's next send to show the message read by no turn");
    const mid = shown(world, runId);
    assert.deepEqual([mid.status, mid.unread, mid.waiting], ["running", [failed], undefined], "the send that started the helper ended, so no turn reads its message");

    writeFileSync(join(world.dir, "again"), "");
    await release(world, runId);
    const end = shown(world, runId);
    assert.deepEqual([end.read, end.unread, end.waiting], [undefined, [failed], undefined], "the next send did not read it");
  });
});
