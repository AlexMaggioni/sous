// A kept program runs a later turn only when that turn's env is the one the program started with.
// sous puts a step's named secrets in the env, so a turn with other secrets, or with a changed
// value, starts a new program that sees its own env. Run against the fake programs in test/fakes,
// whose rule `run` is a shell command the turn runs in the program's environment.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("kept-env-fits");

for (const id of ["claude", "codex"] as const) {
  describe(`the ${id} adapter`, () => {
    test("runs a turn with the same env in the kept program, and a turn with another env in a new one that sees it", async () => {
      const c = fakeCase(ROOT, id, []);
      const seen = join(c.dir, "seen");
      writeFileSync(seen, "");
      writeFileSync(join(c.dir, "rules.json"), JSON.stringify([{ run: `printf '%s|%s;' "$KEPT_A" "$KEPT_B" >> '${seen}'`, answer: "Done." }]));
      const harness = createHarness(id, c.options);
      try {
        const first = await harness.run(c.step({ prompt: "One.", hold: true, env: { KEPT_A: "a1" } }));
        await harness.run(c.step({ prompt: "Two.", resume: first.sessionId, hold: true, env: { KEPT_A: "a1" } }));
        await harness.run(c.step({ prompt: "Three.", resume: first.sessionId, hold: true, env: { KEPT_B: "b1" } }));
        await harness.run(c.step({ prompt: "Four.", resume: first.sessionId, hold: true, env: { KEPT_B: "b2" } }));
        assert.equal(readFileSync(seen, "utf8"), "a1|;a1|;|b1;|b2;");
        const pids = (c.lines() as { pid?: number }[]).map((line) => line.pid).filter((pid) => pid !== undefined);
        assert.equal(new Set(pids).size, 3, "the first two turns share a program, and each other env starts its own");
      } finally {
        await harness.release();
      }
    });
  });
}
