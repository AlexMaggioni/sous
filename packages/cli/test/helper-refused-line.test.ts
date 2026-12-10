// A hands-off starter's line for a helper's question, section 5.5 of
// docs/features/dynamic-workflows/DESIGN.md. The question goes to the member that started the
// helper, and the starter's thread gets a nobody line so the run's result ends with the notes. That
// line names the member that answers in the person's place, in sous status, sous log and the API,
// and does not say that nobody is available.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runOf as apiRun } from "../src/api.js";
import { homePaths } from "../src/home.js";
import { readThread } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, world } from "./helpers/world.js";

test("a helper's question in a hands-off run shows the member that answers it in the person's place", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Which database\\?$", answer: "Thinking it over." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.", "--hands-off");
  await w.until("the agent to start its helper", () => recordOf(w, id).helpers?.[0] !== undefined);
  await w.until("the starter's line for the migrator's question", () => readThread(runOf(w, id)).some((item) => "nobody" in item));

  const status = await w.sous("status", id);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  assert.ok(status.stdout.includes("   migrator -> person, agent answers in the person's place: Which database?"), status.stdout);
  assert.ok(!status.stdout.includes("nobody is available"), status.stdout);

  const log = await w.sous("log", id);
  assert.equal(log.code, 0, log.stdout + log.stderr);
  assert.match(log.stdout, /^-- migrator -> person, agent answers in the person's place {2}\S+\nWhich database\?$/m);
  assert.ok(!log.stdout.includes("nobody is available"), log.stdout);

  const thread = apiRun(homePaths(w.home), id)!.thread;
  const refused = thread.filter((entry) => entry.kind === "refused").map(({ at: _, ...rest }) => rest);
  assert.deepEqual(refused, [{ kind: "refused", from: "migrator", nobody: "Which database?", starter: "agent" }]);
});
