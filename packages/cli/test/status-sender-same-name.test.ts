// A member's tell to a helper names the member alone only when that member started the helper's
// run. Section 16 of docs/features/dynamic-workflows/DESIGN.md says that `sous status` and `sous
// log` "name the member that sent a tell", as "agent -> migrator", or as "agent of run <id> ->
// migrator" when agent did not start the run. A member of another run that has the starter's name
// did not start the run, so its tell reads as that member of its run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, sousAs, start, startCall, startedHelper, world } from "./helpers/world.js";

test("a tell to a helper from a same-named member of another run reads as that member of its run, in sous status and sous log", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." },
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
  ]);
  const other = (await runToEnd(w, "Say hello.")).id;
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  const parent = recordOf(w, helper.id).parent!;
  assert.deepEqual([parent.run, parent.member], [id, "agent"], "the agent of the other run has the starter's name");

  const told = await sousAs(w, "agent", other, "tell", helper.id, "Use MySQL.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const sent = readMessages(runOf(w, helper.id)).find((m) => m.text === "Use MySQL.")!;
  assert.deepEqual(sent.by, { run: other, member: "agent" }, "the tell came from the agent of another run");

  const status = await w.sous("status", helper.id);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  assert.match(status.stdout, new RegExp(`\\n#${sent.seq} agent of run ${other} -> migrator: Use MySQL\\.\\n`));
  const log = await w.sous("log", helper.id);
  assert.equal(log.code, 0, log.stdout + log.stderr);
  assert.match(log.stdout, new RegExp(`\\n-- #${sent.seq} agent of run ${other} -> migrator  `));
});
