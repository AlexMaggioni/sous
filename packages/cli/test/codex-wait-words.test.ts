// A Codex member that may start helpers reads that Codex's tools for its own agents do not see a
// sous helper, so it waits for one by ending its turn. Codex gives its sessions tools for agents of
// its own, wait_agent among them. Live walk-through c's lead on Codex called wait_agent to wait for
// its sous helper, which held its turn, and with it the helper's question, until the tool's own time
// limit (dynamic workflows DESIGN.md section 14, "A lead that ends early"). A Codex member with
// `helpers: false`, and a Claude Code member, read no such line.

import assert from "node:assert/strict";
import { test } from "node:test";
import { notesPath } from "../src/place.js";
import { firstTurn, handoff, recordOf, start, workflowText, world } from "./helpers/world.js";

/** The line a Codex member that may start helpers reads, after the helper sentence. */
const CODEX_WAIT = "Codex's tools for its own agents, such as wait_agent, do not see sous helpers. To wait for a helper, end your turn.";

test("a Codex lead reads that Codex's tools for its own agents do not see its helpers", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  const id = await start(w, "--set", "harness=codex", "Port the parser.");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  const system = (await firstTurn(w, "agent")).system!.split("\n");
  const sentence = system.findIndex((line) => line.startsWith("For a side task, start a helper"));
  assert.ok(sentence >= 0, system.join("\n"));
  assert.equal(system[sentence + 1], CODEX_WAIT, "the line comes right after the helper sentence");
  assert.ok(system[sentence + 2]?.startsWith(`The notes file of the run is ${notesPath(recordOf(w, id).folder)}.`), "the notes line comes next, as before");
});

test("a Codex member that may not start helpers, and a Claude Code member, read nothing of Codex's tools for agents", async (t) => {
  const w = world(t, [
    { system: "You are lead,", match: "^Port the parser\\.$", calls: [handoff("Write it.", "coder")], answer: "Done." },
    { system: "You are coder,", match: "Write it\\.$", calls: [handoff("Ported.", "done")], answer: "Done." },
  ]);
  w.workflow("pair", workflowText(["start: lead", "team:", "  lead:", "    to: [coder]", "  coder:", "    harness: codex", "    helpers: false", "    to: [done]"], "Port the parser."));
  const id = await start(w, "pair");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  for (const member of ["lead", "coder"]) {
    const system = (await firstTurn(w, member)).system!;
    assert.match(system, new RegExp(`^You are ${member},`, "m"), system);
    assert.equal(system.includes("wait_agent"), false, `${member} reads nothing of wait_agent:\n${system}`);
  }
});
