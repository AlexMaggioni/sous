// A room member's start (DESIGN "Children", "Rooms"). A room turn's grant has no start: the room's
// order ends a member's turn, so a helper's result would reach nobody. A start in a turn of the
// room's talk is refused with outside_grant, and the reply says that a room turn cannot start
// helpers, then names the labels in reach. The room goes on, and no child line is written. The
// member's grant keeps its start outside the room's talk.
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

const base = mkdtempSync(join(tmpdir(), "sous-room-children-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

const DONE = { tool: "report", args: { status: "done" } };

/** Two members on `model`: a, whose session may start helpers, and b. */
const members = (model: string) => `const a = session({ label: 'a', model: '${model}', can: { start: true } })
const b = session({ label: 'b', model: '${model}' })
const r = room({ name: 'x', goal: 'Agree.', members: [a, b] })`;

describe("a room member's start", () => {
  for (const [program, model] of PROGRAMS) {
    it(`on ${program}, a start in a room turn is refused with outside_grant and says a room turn cannot start helpers; the room goes on and no child line exists`, async () => {
      const s = childStores(base, ++files);
      const rules = [
        turn("a", 1, { calls: [start("helper", "Run the tests."), say(["b"], "Use the log."), DONE] }),
        turn("b", 1, says([], true)),
        by("helper", { calls: [done("Ran.")], answer: "Ran." }),
      ];
      const { run, journal } = await runOnEndpoint(rules, scriptOf(`${members(model)}\nreturn await r.talk()`), {}, { queue: s.queue, children: s.children });
      const [first] = rowsOf(journal, "a");
      const [call] = callsOf(first, "start");
      assert.deepEqual(call?.reply, { accepted: false, code: "outside_grant", text: `${WORDS.refusals.outside_grant} ${WORDS.grant.roomTurn} ${reachLine(["b"])}` });
      assert.equal(first?.recoveries?.refusedCalls, 1, "the refused start counts");
      assert.equal(callsOf(first, "say")[0]?.reply.accepted, true, "the turn went on and its say was taken");
      const got = plain(run.result) as { ended: string; transcript: unknown[] };
      assert.equal(got.ended, "agreed", run.logs.join("\n"));
      assert.deepEqual(got.transcript, [{ round: 1, from: "a", to: "b", text: "Use the log." }]);
      assert.equal(existsSync(s.file), false, "no child line was written");
      assert.deepEqual(rowsOf(journal, "helper"), [], "no child ran");
    });

    it(`on ${program}, the same member's send outside the room after the talk may start a helper`, async () => {
      const s = childStores(base, ++files);
      const rules = [
        turn("a", 1, says([], true)),
        turn("b", 1, says([], true)),
        turn("a", null, { match: "Run the tests\\.$", calls: [start("helper", "Run the tests."), done("Started.")], answer: "Started." }),
        by("helper", { calls: [done("Ran.")], answer: "Ran." }),
      ];
      const { run, journal } = await runOnEndpoint(rules, scriptOf(`${members(model)}\nawait r.talk()\nreturn await a.send('Run the tests.')`), {}, { queue: s.queue, children: s.children });
      assert.equal(run.result, "Started.", run.logs.join("\n"));
      const [call] = callsOf(rowsOf(journal, "a").at(-1), "start");
      assert.deepEqual(call?.reply, { accepted: true, text: WORDS.started("helper"), name: "helper" });
      assert.equal(rowsOf(journal, "helper").length, 1, "the helper ran");
    });
  }
});
