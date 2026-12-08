// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: an input of start given as null counts as
// left out, the same for each optional input, since some programs send null for an input they
// leave out.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { firstStarts, handoff, recordOf, runOf, start, startCall, world } from "./helpers/world.js";

const LEFT_OUT = { set: null, place: null, why: null };

test("a plain session started with inputs, set, place and why given as null starts as when they are left out", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Survey the code\\.$", calls: [startCall({ name: "scout", prompt: "Look around.", inputs: null, ...LEFT_OUT })], answer: "Started." },
    { system: "You are scout,", match: "^Look around\\.$", calls: [handoff("Looked around.")], answer: "Done." },
    { system: "You are agent,", match: "Looked around\\.$", calls: [handoff("Surveyed.")], answer: "Done." },
  ]);

  const id = await start(w, "Survey the code.");
  const reply = (await firstStarts(w, "agent"))[0]?.reply;
  assert.notEqual(reply?.isError, true, reply?.text);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Surveyed.", ended.stderr);
  assert.ok(
    readMessages(runOf(w, id)).some((message) => message.from === "scout" && message.to === "agent" && message.text === "Looked around."),
    "the helper's result came to the agent",
  );
  const helper = recordOf(w, recordOf(w, id).helpers![0]!.id);
  assert.equal(helper.brief, "Look around.");
  assert.deepEqual(helper.inputs, {});
});

test("a saved workflow started with prompt given as null starts on its brief alone", async (t) => {
  const w = world(t);
  w.workflow("ticket", ["---", "inputs:", "  ticket: { required: true }", "team:", "  fixer:", "    to: [done]", "---", "Fix {{ticket}}.", ""].join("\n"));
  w.rules([
    { system: "You are agent,", match: "^Fix the ticket\\.$", calls: [startCall({ name: "ticket", prompt: null, inputs: { ticket: "TK-142" }, ...LEFT_OUT })], answer: "Started." },
    { system: "You are fixer,", match: "^Fix TK-142\\.$", calls: [handoff("Fixed TK-142.")], answer: "Done." },
    { system: "You are agent,", match: "Fixed TK-142\\.$", calls: [handoff("TK-142 is fixed.")], answer: "Done." },
  ]);

  const id = await start(w, "Fix the ticket.");
  const reply = (await firstStarts(w, "agent"))[0]?.reply;
  assert.notEqual(reply?.isError, true, reply?.text);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "TK-142 is fixed.", ended.stderr);
  assert.ok(
    readMessages(runOf(w, id)).some((message) => message.from === "ticket" && message.to === "agent" && message.text === "Fixed TK-142."),
    "the helper's result came to the agent",
  );
  const helper = recordOf(w, recordOf(w, id).helpers![0]!.id);
  assert.equal(helper.brief, "Fix TK-142.");
});
