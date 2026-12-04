// A stop of a run while one of its helpers starts a helper of its own. The stop reads a run's
// helpers only once that run is stopped, so the helper started meanwhile is stopped too, and no run
// of the tree goes on after sous2 stop.
//
// The test holds the lock of helper a, so the stop waits at a while helper b starts deep. A stop
// that read the whole tree before it stopped a has no deep in its list.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { alive, holdLock, recordOf, runOf, start, world } from "./helpers/world.js";

const startCall = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });

test("sous2 stop also stops the helper that a helper starts while the stop runs", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Port the parser\\.$", calls: [startCall("a", "Read the old parser."), startCall("b", "Start deep.")], answer: "Started two helpers." },
    { system: "You are a,", hold: "never-made", calls: [], answer: "a" },
    { system: "You are b,", match: "^Start deep\\.$", hold: "go-b", calls: [startCall("deep", "Go deep.")], answer: "b started deep" },
    { system: "You are deep,", hold: "never-made", calls: [], answer: "deep" },
  ]);
  const id = await start(w, "Port the parser.");
  const helpers = (run: string) => recordOf(w, run).helpers ?? [];
  const working = (run: string) => existsSync(runOf(w, run).record) && readMessages(runOf(w, run))[0]?.read === true;
  await w.until("helpers a and b to read their tasks", () => helpers(id).length === 2 && helpers(id).every((helper) => working(helper.id)));
  const [a, b] = helpers(id);
  assert.deepEqual([a!.name, b!.name], ["a", "b"]);

  const letGo = await holdLock(t, w, a!.id);
  const stopping = w.sous2("stop", id);
  // The stop has stopped the run and sent a's worker SIGTERM, and a's worker waits for a's lock to
  // write that it stopped.
  const waiter = join(runOf(w, a!.id).dir, `lock.${recordOf(w, a!.id).pid}.tmp`);
  await w.until("the stop to reach helper a", () => recordOf(w, id).status === "stopped" && existsSync(waiter), 6_000);
  writeFileSync(join(w.dir, "go-b"), "");
  await w.until("helper b to start deep", () => helpers(b!.id).some((helper) => helper.name === "deep"), 6_000);
  letGo();
  const stopped = await stopping;
  assert.equal(stopped.code, 0, stopped.stderr);

  const deep = helpers(b!.id).find((helper) => helper.name === "deep")!;
  assert.match(stopped.stdout, new RegExp(`Its helper deep, run ${deep.id}, is stopped\\.`));
  const tree = [id, a!.id, b!.id, deep.id];
  const states = () =>
    tree.map((run) => {
      const record = recordOf(w, run);
      const worker = record.pid !== undefined && alive(record.pid) ? ", its worker lives" : "";
      return `${record.parent?.name ?? "the run"}: ${record.status}${worker}`;
    });
  const want = ["the run: stopped", "a: stopped", "b: stopped", "deep: stopped"];
  const end = Date.now() + 20_000;
  while (states().join() !== want.join() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(states(), want);
});
