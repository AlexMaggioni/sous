// A worker killed after a resume and before the member whose turn was cut has its new turn. Each
// round kills the worker right after one more of its saves of members.json, until the save that
// counts the turn. Whatever the round, the member keeps what makes the next worker go on with
// `Continue the task.`, and the page never shows it at work with its last turn's lines.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { alive, handoff, recordOf, runOf, start, world } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

test("a worker killed at any save between sous2 resume and the new turn leaves the cut member to go on with Continue the task", async (t) => {
  for (let save = 1; ; save++) {
    assert.ok(save <= 6, "the worker counts the new turn within six saves of members.json");
    const w = world(t, [
      { match: "^Fix the bug\\.$", hold: "never-made", calls: [], answer: "Working." },
      { match: "^Continue the task\\.$", calls: [handoff("Fixed the bug.")], answer: "Done." },
    ]);
    const id = await start(w, "Fix the bug.");
    const run = runOf(w, id);
    await w.until("the program to read the brief", () => readMessages(run)[0]?.read === true);
    const stopped = await w.sous2("stop", id);
    assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
    const [member, cut] = Object.entries(readMembers(run))[0]!;
    assert.deepEqual([cut.goOn, cut.running, cut.turn], [true, false, 1], "the stop cut the member's first turn");

    const resumed = await w.sous2With({ env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${KILLER}`.trim(), SOUS2_TEST_KILL_AFTER_SAVE: String(save) } }, "resume", id);
    assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
    const worker = recordOf(w, id).pid!;
    await w.until(`the worker to be killed after save ${save}`, () => !alive(worker), 10_000);
    const left = readMembers(run)[member]!;
    t.diagnostic(`killed after save ${save}: ${JSON.stringify({ goOn: left.goOn, waits: left.waits, running: left.running, turn: left.turn })}`);
    // The page shows a running member's lines of its turn, so a member that runs has its new turn.
    if (left.running) assert.equal(left.turn, 2, `after save ${save} the member runs with its last turn: ${JSON.stringify(left)}`);

    const again = await w.sous2("resume", id);
    assert.equal(again.code, 0, again.stdout + again.stderr);
    const ended = await w.sous2("wait", id);
    assert.equal(ended.code, 0, `killed after save ${save}, which left ${JSON.stringify(left)}, the run ended: ${ended.stdout}${ended.stderr}`);
    assert.equal(ended.stdout.trim(), "Fixed the bug.");
    assert.deepEqual(
      w.turns().map((turn) => turn.prompt),
      ["Fix the bug.", "Continue the task."],
      `killed after save ${save}`,
    );
    // The kills before this one covered each save from the resume to the counted turn.
    if ((left.turn ?? 0) > 1) break;
  }
});
