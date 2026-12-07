// Two rounds at once fire a schedule's minute once. Each is sous _round --at with the same time,
// in a process of its own. The project's post-checkout hook sleeps two seconds, so the first round
// is still making its run's worktree when the second reads the entry. The round marks the minute
// handled before it starts the run, so the second finds it handled and starts nothing.

import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { listRuns } from "../src/store.js";
import { HOUR, nextStep, ok, tokyo, turnOn } from "./helpers/schedules.js";
import { handoff, recordOf, type World } from "./helpers/world.js";

/** The ids of the runs in the world's home. */
const runs = (w: World) => listRuns(homePaths(w.home));

test("two rounds at the same time start one run between them, while the worktree is slow to make", async (t) => {
  const w = tokyo(t);
  w.rules([{ calls: [handoff("Found none.", "done")], answer: "Done." }]);
  // The default place, a worktree, so git runs the post-checkout hook.
  w.workflow("scout", ["---", "on:", '  schedule: "0 * * * *"', "team:", "  scout:", "    to: [done]", "---", "Look for tickets.", ""].join("\n"));
  const hook = join(w.projectDir, ".git", "hooks", "post-checkout");
  writeFileSync(hook, "#!/bin/sh\nsleep 2\n");
  chmodSync(hook, 0o755);
  const handled = await turnOn(w, "scout");
  const at = new Date(nextStep(handled, HOUR) + 5 * 60_000).toISOString();

  const results = await Promise.all([w.sous("_round", "--at", at), w.sous("_round", "--at", at)]);
  for (const result of results) ok(result);
  const ids = results.flatMap((result) => result.stdout.split("\n").filter(Boolean));
  assert.equal(ids.length, 1, `one id across both rounds: ${ids.join(", ")}`);
  const marked = runs(w).filter((id) => recordOf(w, id).schedule !== undefined);
  assert.deepEqual(marked, ids);
  assert.deepEqual(runs(w), ids);
});
