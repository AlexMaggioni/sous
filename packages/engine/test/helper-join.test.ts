// A join of a helper's entry opens its session in the folder the helper worked in: the helper's own
// worktree when its start asked for one (design 5.2 and 10.1).

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { joinOf } from "../src/join.js";
import { startRun } from "../src/dispatch.js";
import { agent, plan } from "./helpers/plan.js";
import { handoff, world } from "./helpers/world.js";

const TICKET = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: { mode: "on", max: 8, depth: 2 } })]);

test("a join of a helper's entry in a worktree of its own opens the session in that worktree", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [{ tool: "start", args: { name: "scout", prompt: "Find the parser.", place: "worktree" } }] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const helper = joinOf(w.home, id, "implement.1/~scout/main.1");
  assert.deepEqual([helper.entry, helper.folder], ["implement.1/~scout/main.1", join(w.home.worktrees, `${id}-implement-1-scout`)]);
  assert.equal(joinOf(w.home, id, "implement.1").folder, w.record(id).folder);
});
