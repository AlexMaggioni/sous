// Which turns of a room member may start helpers (DESIGN "Children", "Rooms"). The reply to any
// start in a turn of the room's talk says that a room turn cannot start helpers: also the start of
// a member whose session lists no start, which the endpoint refuses before the start's own check.
// A member's send with `in` is no turn of the room's talk, so a member whose session has
// `can.start` may start a helper in it.
//
// The steps run on each fake program with the run's endpoint open, with the run's queue and child
// lines on files of their own.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { reachLine, WORDS } from "../src/protocol/words.js";
import { by, callsOf, childStores, done, rowsOf, say, start } from "./helpers/children.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";
import { plain, says, turn } from "./helpers/room-fakes.js";

const base = mkdtempSync(join(tmpdir(), "sous-room-children-turns-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

const DONE = { tool: "report", args: { status: "done" } };

/** Two members on `model` in room x: a, with the `can` given, and b. */
const members = (model: string, can: string) => `const a = session({ label: 'a', model: '${model}'${can} })
const b = session({ label: 'b', model: '${model}' })
const r = room({ name: 'x', goal: 'Agree.', members: [a, b] })`;

describe("the turns of a room member that may start helpers", () => {
  for (const [program, model] of PROGRAMS) {
    it(`on ${program}, a start in a room turn from a member whose session lists no start is refused with outside_grant and says a room turn cannot start helpers`, async () => {
      const s = childStores(base, ++files);
      const rules = [
        turn("a", 1, { calls: [start("helper", "Run the tests."), say(["b"], "Use the log."), DONE] }),
        turn("b", 1, says([], true)),
        by("helper", { calls: [done("Ran.")], answer: "Ran." }),
      ];
      const { run, journal } = await runOnEndpoint(rules, scriptOf(`${members(model, "")}\nreturn await r.talk()`), {}, { queue: s.queue, children: s.children });
      const [first] = rowsOf(journal, "a");
      const [call] = callsOf(first, "start");
      assert.deepEqual(call?.reply, { accepted: false, code: "outside_grant", text: `${WORDS.refusals.outside_grant} ${WORDS.grant.roomTurn} ${reachLine(["b"])}` });
      assert.equal(callsOf(first, "say")[0]?.reply.accepted, true, "the turn went on and its say was taken");
      const got = plain(run.result) as { ended: string; transcript: unknown[] };
      assert.equal(got.ended, "agreed", run.logs.join("\n"));
      assert.deepEqual(got.transcript, [{ round: 1, from: "a", to: "b", text: "Use the log." }]);
      assert.equal(existsSync(s.file), false, "no child line was written");
      assert.deepEqual(rowsOf(journal, "helper"), [], "no child ran");
    });

    it(`on ${program}, a member's send with in, which is no turn of the room's talk, may start a helper`, async () => {
      const s = childStores(base, ++files);
      const rules = [
        by("a", { match: "Run the tests\\.", calls: [start("helper", "Run the tests."), done("Started.")], answer: "Started." }),
        by("helper", { calls: [done("Ran.")], answer: "Ran." }),
      ];
      const script = scriptOf(`${members(model, ", can: { start: true }")}\nreturn await a.send('Run the tests.', { in: r })`);
      const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
      assert.equal(run.result, "Started.", run.logs.join("\n"));
      const [call] = callsOf(rowsOf(journal, "a")[0], "start");
      assert.deepEqual(call?.reply, { accepted: true, text: WORDS.started("helper"), name: "helper" });
      assert.equal(rowsOf(journal, "helper").length, 1, "the helper ran");
    });
  }
});
