// What a step sends its program carries no output schema: no outputFormat on Claude Code, no
// outputSchema on Codex. The step's schema reaches the agent in its turn's note, and the result
// comes back through sous's report. A caller that still sends a schema field gets none either.
// Run against the fake programs in test/fakes, whose log keeps the schema each turn got.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("no-native-schema");
const SCHEMA = { type: "object", properties: { fixed: { type: "boolean" } }, required: ["fixed"] };

/** The fields of the fake's log lines these tests read. */
interface Line {
  argv?: string[];
  schema?: unknown;
  outcome?: string;
}

describe("a step's program gets no output schema", () => {
  for (const [id, title] of [
    ["claude", "sends no outputFormat on Claude Code"],
    ["codex", "sends no outputSchema on Codex"],
  ] as const) {
    test(title, async () => {
      const c = fakeCase(ROOT, id, [{ match: "^Fix", answer: "Fixed the sign." }]);
      const harness = createHarness(id, c.options);
      try {
        // A schema field the Step type no longer has, as an old caller would send it.
        const result = await harness.run(c.step({ prompt: "Fix the sign.", ...({ schema: SCHEMA } as object) }));
        const [line] = (c.lines() as Line[]).filter((entry) => entry.outcome !== undefined);
        assert.equal(line?.schema, null);
        assert.equal(line?.argv?.some((arg) => arg.startsWith("--json-schema")) ?? false, false);
        assert.equal(result.text, "Fixed the sign.");
        assert.equal("value" in result, false);
      } finally {
        await harness.release();
      }
    });
  }
});
