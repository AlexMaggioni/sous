// A turn sous started because the session's queue held something, cut off and continued from its
// recorded session, runs again from its start: it sends `You have new messages.` again, with the
// same messages in its note, and never Continue the task. So a resumed child's woken turn sends the
// prompt its first run sent (DESIGN "Turns", "Children"; the crash matrix's "killed before a report").
// A room turn after the first round has the room's words for the same prompt, and goes the same way
// with its room note. This checks the steps module's continuation only, not a room cut by a crash.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { laterNote, NEW_MESSAGES } from "../src/room/prompt.js";
import { createSteps } from "../src/steps/steps.js";
import type { AgentSessionRef } from "../src/workflow-result.js";
import { fakePlace, onFakes, routed } from "./helpers/fake-steps.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const MESSAGES = "Messages sent to you since your last turn:\n\nFrom lead:\nOne more thing.";
const ROOM = { name: "pick", goal: "Pick a store.", members: [{ label: "claude" }, { label: "gpt" }], turns: "together", hears: "all" } as const;
const ROOM_NOTE = laterNote(ROOM, "claude", [{ round: 1, from: "gpt", to: "all", text: "A queue." }], 0, 2);

/** Runs `first` in a new session of `label`, then `prompt` with `note` continued from that session, and gives the fakes' lines. */
async function continued(model: string, label: string, first: string, prompt: string, note: string) {
  const place = fakePlace();
  let opened: AgentSessionRef | undefined;
  const before = createSteps(onFakes(place));
  try {
    await before.run(first, routed(before, { label, model }, { onSessionOpen: (ref: AgentSessionRef) => (opened ??= ref) }));
  } finally {
    await before.dispose();
  }
  assert.ok(opened);
  const steps = createSteps(onFakes(place));
  try {
    await steps.run(prompt, routed(steps, { label, model }, { continueFromSession: opened, note }));
  } finally {
    await steps.dispose();
  }
  return { lines: place.lines(), opened };
}

for (const [harness, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-6.1-sol"],
] as const) {
  describe(`a new messages turn on ${harness}`, () => {
    it("continued from its recorded session sends You have new messages. again, with its messages in the note", async () => {
      const { lines, opened } = await continued(model, "tester", "Write tests for add.", WORDS.newMessages, MESSAGES);
      assert.deepEqual([lines[1]?.resume, lines[1]?.sessionId], [true, opened.sessionId], "the second request continues the session");
      assert.deepEqual(lines[1]?.texts, [MESSAGES, WORDS.newMessages]);
    });

    it("of a room after its first round, continued from its recorded session, sends the room's words again with its room note", async () => {
      assert.equal(NEW_MESSAGES, WORDS.newMessages, "the room's words for the prompt are the queue's");
      const { lines, opened } = await continued(model, "claude", "The room opens.", NEW_MESSAGES, ROOM_NOTE);
      assert.deepEqual([lines[1]?.resume, lines[1]?.sessionId], [true, opened.sessionId], "the second request continues the session");
      assert.deepEqual(lines[1]?.texts, [ROOM_NOTE, NEW_MESSAGES]);
    });
  });
}
