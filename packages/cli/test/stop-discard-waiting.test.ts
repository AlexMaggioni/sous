// sous stop fails nothing when sous discard deletes a run in the middle of it, with a helper that
// waits for its starter's answer. Neither run runs, so sous discard may delete either one, and sous
// stop writes both: the helper's stop, and the message that tells its starter. The hook in
// helpers/discard.ts deletes the run's folder right after the command's Nth read of its record, for
// each N until the command reads it fewer times. Each command starts from the same copy of both
// folders, made once the starter's worker was killed, so nothing changes them between two commands.

import assert from "node:assert/strict";
import { test } from "node:test";
import { shownStatus } from "../src/show.js";
import { readMembers, readMessages } from "../src/store.js";
import { discardAfterRead, eachRead, keepRuns } from "./helpers/discard.js";
import { alive, handoff, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("a waiting helper or its starter's run, discarded while sous stop stops either one, never makes sous stop throw", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", answer: "Noted." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = (await startedHelper(w, id)).id;
  await w.until("the agent to read the migrator's question", () => readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which database?" && m.read === true));
  await w.until("the agent's turn to end", () => readMembers(runOf(w, id)).agent?.running !== true && recordOf(w, helper).status === "waiting");
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the agent's worker to end", () => !alive(worker), 10_000);
  assert.deepEqual([shownStatus(recordOf(w, id)), shownStatus(recordOf(w, helper))], ["interrupted", "waiting"], "neither run runs");

  const names = { [id]: "the starter's run", [helper]: "the helper" };
  const restore = keepRuns(w, [id, helper]);
  for (const [stopped, discarded] of [
    [helper, helper],
    [id, helper],
    [helper, id],
    [id, id],
  ] as const) {
    await eachRead(w, discarded, ["stop", stopped], restore, (ran, n) =>
      assert.equal(ran.code, 0, `sous stop of ${names[stopped]}, ${names[discarded]} deleted after read ${n}:\n${ran.stdout}${ran.stderr}`),
    );
    assert.equal(recordOf(w, stopped).status, "stopped", `sous stop of ${names[stopped]} stopped it once nothing was deleted`);
  }

  restore();
  const gone = await w.sousWith({ env: discardAfterRead(id, 1) }, "stop", id);
  assert.equal(gone.code, 0, gone.stdout + gone.stderr);
  assert.equal(gone.stdout, `Run ${id} is gone.\n`, "the run deleted after sous stop found it");
});
