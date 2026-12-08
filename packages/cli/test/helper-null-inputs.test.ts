// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: an input of start given as null counts as
// left out, the same for each optional input, since some programs send null for an input they
// leave out. Stages 2 and 3 give set, place and why their effect, so a null one starts the helper
// on its default settings, in its default place, with no reason in its record.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { firstHelper, firstStarts, handoff, recordOf, repliesOf, runOf, start, startCall, startedText, turnsOf, world } from "./helpers/world.js";

const LEFT_OUT = { set: null, place: null, why: null };

test("a plain session started with inputs, set, place and why given as null starts as when they are left out", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Survey the code\\.$", calls: [startCall({ name: "scout", prompt: "Look around.", inputs: null, ...LEFT_OUT })], answer: "Started." },
    { system: "You are scout,", match: "^Look around\\.$", calls: [handoff("Looked around.")], answer: "Done." },
    { system: "You are agent,", match: "Looked around\\.$", calls: [handoff("Surveyed.")], answer: "Done." },
  ]);

  const id = await start(w, "Survey the code.");
  const [call] = await firstStarts(w, "agent");
  const entry = firstHelper(w, id, call);
  const starter = recordOf(w, id);
  assert.deepEqual(repliesOf([call!]), [
    [false, startedText("scout", entry.id, "a plain session on Claude Code, since no workflow or agent is named scout.", `It shares your folder ${starter.folder}.`)],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Surveyed.", ended.stderr);
  assert.ok(
    readMessages(runOf(w, id)).some((message) => message.from === "scout" && message.to === "agent" && message.text === "Looked around."),
    "the helper's result came to the agent",
  );
  const helper = recordOf(w, entry.id);
  assert.equal(helper.brief, "Look around.");
  assert.deepEqual(helper.inputs, {});
  assert.deepEqual([helper.place, helper.folder], ["folder", starter.folder], "a null place shares the starter's folder");
  assert.deepEqual(helper.parent, { run: id, member: "agent", name: "scout" }, "a null why leaves no reason");
  assert.deepEqual(
    turnsOf(w.turns(), "scout").map((turn) => [turn.program, turn.model, turn.effort]),
    [["claude", null, null]],
    "a null set leaves the defaults",
  );
});

test("a saved workflow started with prompt given as null starts on its brief alone, in the place and on the model its file says", async (t) => {
  const w = world(t);
  w.workflow(
    "ticket",
    ["---", "inputs:", "  ticket: { required: true }", "place: worktree", "start: fixer", "team:", "  fixer:", "    model: haiku", "    to: [done]", "---", "Fix {{ticket}}.", ""].join("\n"),
  );
  w.rules([
    { system: "You are agent,", match: "^Fix the ticket\\.$", calls: [startCall({ name: "ticket", prompt: null, inputs: { ticket: "TK-142" }, ...LEFT_OUT })], answer: "Started." },
    { system: "You are fixer,", match: "^Fix TK-142\\.$", calls: [handoff("Fixed TK-142.")], answer: "Done." },
    { system: "You are agent,", match: "Fixed TK-142\\.$", calls: [handoff("TK-142 is fixed.")], answer: "Done." },
  ]);

  const id = await start(w, "Fix the ticket.");
  const [call] = await firstStarts(w, "agent");
  const entry = firstHelper(w, id, call);
  const helper = recordOf(w, entry.id);
  assert.deepEqual([helper.place, helper.branch], ["worktree", `sous/${entry.id}`], "a null place keeps the workflow's place");
  assert.deepEqual(repliesOf([call!]), [
    [
      false,
      startedText(
        "ticket",
        entry.id,
        "the workflow ticket with 1 member, fixer (Claude Code, haiku).",
        `It works in ${helper.folder} on the branch sous/${entry.id}, made from your last commit. Your uncommitted changes are not in it.`,
      ),
    ],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "TK-142 is fixed.", ended.stderr);
  assert.ok(
    readMessages(runOf(w, id)).some((message) => message.from === "ticket" && message.to === "agent" && message.text === "Fixed TK-142."),
    "the helper's result came to the agent",
  );
  assert.equal(helper.brief, "Fix TK-142.");
  assert.deepEqual(
    turnsOf(w.turns(), "fixer").map((turn) => [turn.program, turn.model, turn.effort]),
    [["claude", "haiku", null]],
    "a null set leaves the file's model",
  );
});

test("a why given is the helper's reason in its record, and a why that is not text is refused", async (t) => {
  const w = world(t);
  w.rules([
    {
      system: "You are agent,",
      match: "^Survey the code\\.$",
      calls: [startCall({ name: "scout", prompt: "Look around.", why: 1 }), startCall({ name: "scout", prompt: "Look around.", why: "A second look finds what the first missed." })],
      answer: "Started.",
    },
    { system: "You are scout,", match: "^Look around\\.$", calls: [handoff("Looked around.")], answer: "Done." },
    { system: "You are agent,", match: "Looked around\\.$", calls: [handoff("Surveyed.")], answer: "Done." },
  ]);

  const id = await start(w, "Survey the code.");
  const [refused, call] = await firstStarts(w, "agent");
  assert.deepEqual(repliesOf([refused!]), [[true, "`why` takes one line of text."]]);
  const entry = firstHelper(w, id, call);
  assert.equal(recordOf(w, id).helpers?.length, 1, "the refused call left no helper");
  assert.deepEqual(recordOf(w, entry.id).parent, { run: id, member: "agent", name: "scout", why: "A second look finds what the first missed." });
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Surveyed.", ended.stderr);
});
