// The tree's --json gives each run's status as sous status shows it. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md lists `status` among the fields of `--tree --json`. A
// run whose worker died still says running in its record, and sous status shows it as
// interrupted, so the tree's --json says interrupted too.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { alive, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("sous status --tree --json gives a helper whose worker died as interrupted", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  const worker = recordOf(w, helper.id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the migrator's worker to end", () => !alive(worker), 10_000);
  assert.equal(recordOf(w, helper.id).status, "running", "the record still says running");
  const shown = await w.sous("status", helper.id, "--json");
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  assert.equal((JSON.parse(shown.stdout) as { status: string }).status, "interrupted", "sous status shows the helper as interrupted");

  const tree = await w.sous("status", "--tree", id, "--json");
  assert.equal(tree.code, 0, tree.stdout + tree.stderr);
  const runs = JSON.parse(tree.stdout) as Array<{ id: string; status: string }>;
  assert.deepEqual(
    runs.map((run) => [run.id, run.status]),
    [
      [id, "running"],
      [helper.id, "interrupted"],
    ],
  );
});
