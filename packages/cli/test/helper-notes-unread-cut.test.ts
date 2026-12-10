// The unread message in a helper's note, section 5.4 of docs/features/dynamic-workflows/DESIGN.md.
// The note quotes the message's first 200 characters, and ... when it cuts more. A character is a
// code point, so an emoji is never cut in half.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, sousAs, start, startCall, startedHelper, turnWith, waitFor, world } from "./helpers/world.js";

/** The note's quote of a message: its first 200 code points, and ... when it has more. */
function quoted(text: string): string {
  const points = Array.from(text);
  return points.length > 200 ? `${points.slice(0, 200).join("")}...` : text;
}

for (const [what, message] of [
  // An emoji at UTF-16 units 199 and 200: a cut at 200 units would split it.
  ["a longer message is cut at 200 characters with ..., and an emoji stays whole", `${"x".repeat(199)}\u{1F600} and the rest of the message.`],
  // 200 code points but 201 UTF-16 units: whole, with no ...
  ["a message of 200 characters, one of them an emoji, is quoted whole", `${"y".repeat(199)}\u{1F600}`],
] as const) {
  test(what, async (t) => {
    const w = world(t);
    w.rules([
      {
        system: "You are agent,",
        match: "^Migrate the database\\.$",
        calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
        run: waitFor(w, "go-agent"),
        answer: "Started a migrator.",
      },
      { system: "You are agent,", match: "^The helper migrator failed: ", calls: [handoff("Gave up on the migration.")], answer: "Done." },
      { system: "You are migrator,", fail: "The disk is full." },
    ]);
    const id = await start(w, "Migrate the database.");
    const helper = await startedHelper(w, id);
    await w.until("the migrator to fail", () => recordOf(w, helper.id).status === "failed");

    const told = await sousAs(w, "agent", id, "tell", helper.id, message);
    assert.equal(told.code, 0, told.stdout + told.stderr);
    assert.equal(readMessages(runOf(w, helper.id)).at(-1)?.text, message, "the helper's thread keeps the message whole");
    release(w, "go-agent");
    const failure = `The helper migrator failed: ${recordOf(w, helper.id).reason}`;
    const turn = await turnWith(w, failure);
    const quote = quoted(message);
    assert.equal(quote.endsWith("..."), message.length > 201, "only the longer message is cut");
    assert.deepEqual(turn.texts, [
      `The helper migrator, run ${helper.id}, failed. It ended before it read your message: "${quote}" No helper of yours still works. The message below is from migrator.\n\n`,
      failure,
    ]);
  });
}
