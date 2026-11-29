// An adapter stopped as its turn ends keeps that turn's answer. Run against the fake programs in
// test/fakes. The report turn this file also tested went with ticket 2g.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("report-turn");

for (const id of ["claude", "codex"] as const) {
  describe(`the ${id} adapter, stopped as its turn ends`, () => {
    test("keeps the answer of a turn that ended before the stop", async () => {
      const c = fakeCase(ROOT, id, [{ answer: "Done." }]);
      const harness = createHarness(id, c.options);
      const stop = new AbortController();
      // The seam closes at the turn's end, once its answer is in.
      const result = await harness.run(c.step({ prompt: "Say done.", signal: stop.signal }), { steer: (send) => (send === undefined ? stop.abort() : undefined) });
      assert.equal(stop.signal.aborted, true);
      assert.equal(result.text, "Done.");
    });
  });
}
