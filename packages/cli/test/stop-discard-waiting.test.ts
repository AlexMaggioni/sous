// sous stop fails nothing when sous discard deletes a run in the middle of it, with a helper that
// waits for its starter's answer. Neither run runs, so sous discard may delete either one, and sous
// stop writes both: the helper's stop, and the message that tells its starter. The hook deletes the
// run's folder right after the command's Nth read of its record, for each N until the command
// reads it fewer times. Each command starts from the same copy of both folders, made once the
// starter's worker was killed, so nothing changes them between two commands.

import assert from "node:assert/strict";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { alive, handoff, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

const HOOK = new URL("./helpers/discard-after-read.mjs", import.meta.url).href;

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

  const names = { [id]: "the starter's run", [helper]: "the helper" };
  const kept = (run: string) => join(w.dir, `kept-${run}`);
  for (const run of [id, helper]) cpSync(runOf(w, run).dir, kept(run), { recursive: true });
  const restore = () => {
    for (const run of [id, helper]) {
      rmSync(runOf(w, run).dir, { recursive: true, force: true });
      cpSync(kept(run), runOf(w, run).dir, { recursive: true });
    }
  };
  for (const [stopped, discarded] of [
    [helper, helper],
    [id, helper],
    [helper, id],
    [id, id],
  ] as const) {
    for (let n = 1; ; n++) {
      restore();
      const env = { NODE_OPTIONS: `--import ${HOOK}`, SOUS_TEST_DISCARD_RUN: discarded, SOUS_TEST_DISCARD_AFTER_READ: String(n) };
      const ran = await w.sousWith({ env }, "stop", stopped);
      assert.equal(ran.code, 0, `sous stop of ${names[stopped]}, ${names[discarded]} deleted after read ${n}:\n${ran.stdout}${ran.stderr}`);
      if (existsSync(runOf(w, discarded).dir)) break;
    }
    assert.equal(recordOf(w, stopped).status, "stopped", `sous stop of ${names[stopped]} stopped it once nothing was deleted`);
  }

  restore();
  const gone = await w.sousWith({ env: { NODE_OPTIONS: `--import ${HOOK}`, SOUS_TEST_DISCARD_RUN: id, SOUS_TEST_DISCARD_AFTER_READ: "1" } }, "stop", id);
  assert.equal(gone.code, 0, gone.stdout + gone.stderr);
  assert.equal(gone.stdout, `Run ${id} is gone.\n`, "the run deleted after sous stop found it");
});
