// The one rule for a turn that stopped early: a slash step continued from its recorded session
// sends its slash prompt again, since a command such as /goal may not outlive the program. The note
// goes apart, as on a first turn, and no turn is Continue the task. On Codex a skill's command goes
// as the skill's $ name.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentSessionRef } from "../src/workflow-result.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { createSteps } from "../src/steps/steps.js";
import { fakePlace, onFakes, plantSkill, routed, said } from "./helpers/fake-steps.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

for (const [harness, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-6.1-sol"],
] as const) {
  describe(`a slash step on ${harness}`, () => {
    it("continued from its recorded session sends its slash prompt again, with the note apart", async () => {
      const place = fakePlace();
      plantSkill(place, "canary");
      let first: AgentSessionRef | undefined;
      const steps = createSteps(onFakes(place));
      try {
        await steps.run("/canary", routed(steps, { label: "canary", model }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
      } finally {
        await steps.dispose();
      }
      assert.ok(first);
      const resumed = createSteps(onFakes(place, { note: { text: "Use the main branch." } }));
      try {
        await resumed.run("/canary", routed(resumed, { label: "canary", model }, { continueFromSession: first }));
      } finally {
        await resumed.dispose();
      }
      const [, continued] = place.lines();
      assert.deepEqual([continued?.texts, continued?.sessionId], [["Use the main branch.", said(harness, "/canary")], first.sessionId]);
      assert.ok(!place.lines().some((line) => line.prompt.startsWith(CONTINUE_PROMPT)), "no Continue the task. turn");
    });
  });
}
