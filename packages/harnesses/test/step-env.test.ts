// A step's env reaches its program's environment, over the person's own and the account's, so a
// shell command the agent runs sees it. sous puts the session's SOUS_SESSION_TOKEN there. Run
// against the fake programs in test/fakes, whose rule `run` is a shell command the turn runs as a
// model's Bash call would.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("step-env");

for (const id of ["claude", "codex"] as const) {
  describe(`the ${id} adapter`, () => {
    test("puts the step's env in the program's environment", async () => {
      const c = fakeCase(ROOT, id, []);
      const out = join(c.dir, "seen");
      const harness = createHarness(id, c.options);
      // The rules file is the case's own, so the rule can name the case's folder.
      const rules = [{ run: `printf '%s|%s' "$SOUS_SESSION_TOKEN" "$STEP_ENV_OTHER" > '${out}'`, answer: "Done." }];
      writeFileSync(join(c.dir, "rules.json"), JSON.stringify(rules));
      const result = await harness.run(c.step({ prompt: "Run it.", env: { SOUS_SESSION_TOKEN: "run-a.0123abcd", STEP_ENV_OTHER: "two" } }), {});
      assert.equal(result.text, "Done.");
      assert.equal(readFileSync(out, "utf8"), "run-a.0123abcd|two");
    });
  });
}
