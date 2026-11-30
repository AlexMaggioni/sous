// The words of a refused start from a session that lists no start (DESIGN "Grants", "Children";
// scenario 13 of ACCEPTANCE.md). A session with no `can.start` lists no start, so the endpoint
// refuses the call before the start's own check runs. The reply still gives the start check's
// sentence, WORDS.grant.noStart, before the line of the labels in reach, as a start refused by the
// grant does.
//
// The steps run on each fake program with the run's endpoint open, which answers the fakes' calls.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reachLine, WORDS } from "../../src/protocol/words.js";
import { by, callsOf, done, rowsOf, start } from "../helpers/children.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "../helpers/protocol-steps.js";

/** The reply a start refused for want of `start` in the grant gets, with these labels in reach. */
const noStart = (reach: string[]) => `${WORDS.refusals.outside_grant} ${WORDS.grant.noStart} ${reachLine(reach)}`;

describe("a start from a session that lists no start", () => {
  for (const [program, model] of PROGRAMS) {
    it(`on ${program}, a start from a session with no can is refused with outside_grant, and its text holds the start check's sentence and the reach line`, async () => {
      const script = scriptOf(`const impl = session({ label: 'impl', model: '${model}' })
return await impl.send('Fix add.')`);
      const rules = [by("impl", { match: "Fix add", calls: [start("helper", "Run the tests."), done("Fixed.")], answer: "Fixed." })];
      const { run, journal } = await runOnEndpoint(rules, script);
      assert.equal(run.result, "Fixed.", run.logs.join("\n"));
      const [call] = callsOf(rowsOf(journal, "impl")[0], "start");
      assert.deepEqual(call?.reply, { accepted: false, code: "outside_grant", text: noStart([]) });
    });

    it(`on ${program}, a start from a session whose can has say and no start gives the same sentence before the labels it reaches`, async () => {
      const script = scriptOf(`const reviewer = session({ label: 'reviewer', model: '${model}' })
const impl = session({ label: 'impl', model: '${model}', can: { say: [reviewer] } })
return await impl.send('Fix add.')`);
      const rules = [by("impl", { match: "Fix add", calls: [start("helper", "Run the tests."), done("Fixed.")], answer: "Fixed." })];
      const { run, journal } = await runOnEndpoint(rules, script);
      assert.equal(run.result, "Fixed.", run.logs.join("\n"));
      const [call] = callsOf(rowsOf(journal, "impl")[0], "start");
      assert.deepEqual(call?.reply, { accepted: false, code: "outside_grant", text: noStart(["reviewer"]) });
    });
  }
});
