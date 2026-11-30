// An adapter stopped as its turn ends keeps that turn's answer. Run against the fake programs in
// test/fakes. The report turn this file also tested went with ticket 2g.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Steer } from "../src/seam.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("report-turn");

async function until(check: () => boolean, ms: number, what: string) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(what);
    await new Promise((done) => setTimeout(done, 20));
  }
}

for (const id of ["claude", "codex"] as const) {
  describe(`the ${id} adapter, stopped as its turn ends`, () => {
    test("keeps the answer of a turn that ended before the stop", async () => {
      // On Codex the gate holds the turn until the seam is open. Without it the turn/start reply
      // and the turn's end can come in one read, the seam never opens, and so no stop comes.
      // Claude Code's seam opens on the turn's init, which always comes before its result.
      const c = fakeCase(ROOT, id, [{ ...(id === "codex" ? { hold: "go" } : {}), answer: "Done." }]);
      const harness = createHarness(id, c.options);
      const stop = new AbortController();
      const seams: Array<Steer | undefined> = [];
      // The seam closes at the turn's end, once its answer is in. The stop comes then.
      const run = harness.run(c.step({ prompt: "Say done.", signal: stop.signal }), {
        steer: (send) => {
          seams.push(send);
          if (send === undefined) stop.abort();
        },
      });
      try {
        await until(() => seams.length > 0, 10_000, "the adapter never opened the steer seam");
        writeFileSync(join(c.dir, "go"), "");
        const result = await run;
        assert.equal(stop.signal.aborted, true);
        assert.equal(result.text, "Done.");
        // One seam opened, and it closed once: at the turn's end, before the stop.
        assert.deepEqual(seams.map((send) => typeof send), ["function", "undefined"]);
      } finally {
        writeFileSync(join(c.dir, "go"), "");
        await run.catch(() => undefined);
      }
    });
  });
}
