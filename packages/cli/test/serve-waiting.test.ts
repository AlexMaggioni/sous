// What sous serve gives the page of a message that no turn has read yet while its recipient's step
// still runs (DESIGN "Children"): a later turn may read it, so the page shows it as waiting for a
// turn, never as read by no turn. Once a turn reads it, it shows on that turn's call alone. The run
// is real, on the fake programs: the lead starts fix-add, reports working, and its turn waits until
// the file "release" exists, so fix-add's result reaches the lead's queue while the lead's turn
// runs.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords, loadRecord } from "@sous-run/engine";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";
import { storedMessages } from "./helpers/lead-and-helpers.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });
/** A shell command that waits, for at most 30 seconds, until the file exists. */
const waitFor = (file: string) => `i=0; while [ ! -e '${file}' ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done`;

const rules = (release: string) => [
  by("lead", { match: "^Start one helper", calls: [{ tool: "start", args: { name: "fix-add", prompt: "Fix add in calc.js." } }, working], run: waitFor(release), answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("Add fixed.")], answer: "Add fixed." }),
  by("fix-add", { calls: [done("Fixed add.")], answer: "Fixed add." }),
];

const HELPER = `export const meta = { name: 'helper', description: 'A lead and one helper', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 1, model: 'haiku' } } })
return await lead.send("Start one helper named fix-add.")`;

/** Poll a read until it holds, or 30 seconds pass. */
async function until(ready: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i++) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe("sous serve's messages waiting for a turn", () => {
  it("gives a running recipient's last call the message its turn has not read yet as waiting, and the turn that reads it that message alone", async (t) => {
    const world = fakeWorld(t, { rules: [] });
    const release = join(world.dir, "release");
    world.rules(rules(release));
    world.workflow("helper", HELPER);
    const run = await world.sous("run", "helper", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;

    await until(() => storedMessages(world.paths.records, runId).length === 1, "fix-add's result to reach the lead's queue");
    const [message] = storedMessages(world.paths.records, runId);
    const live = stepDetail(world.paths, runId, "lead");
    assert.equal(live.status, "running", "the lead's turn still runs");
    assert.deepEqual(live.waiting, [{ id: message!.id, from: { kind: "child", session: "fix-add", event: "done" }, text: message!.text, result: "Fixed add." }]);
    assert.equal(live.unread, undefined, "a turn may still read it, so it is not read by no turn");

    writeFileSync(release, "");
    await until(() => loadRecord(world.paths, runId)?.pid === undefined, "the worker to end");
    const second = stepDetail(world.paths, runId, "lead", 2);
    assert.deepEqual(second.deliveries?.map((one) => one.id), [message!.id]);
    assert.deepEqual([second.waiting, second.unread], [undefined, undefined], "a message a turn read shows on that turn alone");
  });
});
