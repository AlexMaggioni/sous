// The queue through the API (triggers design 8.6, 9.1 and 9.3): `group` on POST /runs and each
// shape it refuses, `queued` in Started with how many runs are ahead, GET /runs?status=queued, the
// record that keeps its group, the latest request that sets a group's cap, and attached files whose
// names the file system takes as one, which leave no run whether the start begins or is queued.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { holding, queueIds, sousBranches, worktreesOf } from "./helpers/queue.js";
import { server } from "./helpers/server.js";
import { release, world, type World } from "./helpers/world.js";

/** Asserts that `call` fails with this status and sentence. */
async function refused(call: Promise<unknown>, status: number, error: string): Promise<void> {
  await assert.rejects(call, (thrown: unknown) => {
    assert.ok(thrown instanceof SousError, String(thrown));
    assert.equal(thrown.status, status);
    assert.equal(thrown.message, error);
    return true;
  });
}

/** The run folders of the home. */
const runFolders = (w: World) => (existsSync(w.home.runs) ? readdirSync(w.home.runs) : []);

test("`group` on POST /runs is a name that does not start with project: and a whole cap of at least 1, and any other shape is a 400", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n" });
  const { client } = await server(t, w);
  const shape = "`group` must be an object with the text `name`, which does not start with project:, and `cap`, a whole number of at least 1.";
  const bad = ["nightly", null, [], { name: "nightly" }, { cap: 2 }, { name: "", cap: 2 }, { name: 7, cap: 2 }, { name: "project:/work", cap: 2 }, { name: "nightly", cap: 0 }, { name: "nightly", cap: 1.5 }, { name: "nightly", cap: "2" }];
  for (const group of bad) await refused(client.runs.start({ project: w.projectDir, workflow: "quick", group } as never), 400, shape);
  assert.deepEqual(runFolders(w), []);
});

test("Started says how many runs are ahead, GET /runs?status=queued lists the queued runs, and the record keeps its group", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/workflows/busy.yaml": holding(w, "go-busy"), ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n" });
  const { client } = await server(t, w);
  const group = { name: "nightly", cap: 1 };
  const busy = await client.runs.start({ project: w.projectDir, workflow: "busy", group });
  assert.equal(busy.queued, undefined);
  const first = await client.runs.start({ project: w.projectDir, workflow: "quick", group });
  const second = await client.runs.start({ project: w.projectDir, workflow: "quick", group });
  assert.deepEqual(first.queued, { ahead: 0 });
  assert.deepEqual(second.queued, { ahead: 1 });
  assert.deepEqual(w.record(first.id).group, group);
  assert.deepEqual((await client.runs.list({ status: "queued" })).map((row) => row.id).sort(), [first.id, second.id].sort());
  assert.deepEqual(
    (await client.runs.list({ status: "queued" })).map((row) => row.status),
    ["queued", "queued"],
  );
  const view = await client.runs.get(first.id);
  assert.equal(view.status, "queued");
  assert.deepEqual([view.can.stop, view.can.discard, view.can.resume], [true, true, false]);

  // The latest request that names the group sets its cap: with 3, the two queued runs begin at
  // once, and the third waits behind them, with no entry ahead of it.
  const third = await client.runs.start({ project: w.projectDir, workflow: "quick", group: { name: "nightly", cap: 3 } });
  assert.deepEqual(third.queued, { ahead: 0 });
  for (const id of [first.id, second.id]) assert.notEqual(w.record(id).status, "queued");
  for (const id of [first.id, second.id, third.id]) await w.until(`run ${id} to end`, () => w.record(id).status === "done");
  assert.deepEqual(queueIds(w), []);
  release(w, "go-busy");
  await w.until("the busy run to end", () => shownStatus(w.record(busy.id)) === "done");
});

/** Whether the world's file system takes these two names as one file. */
function clash(w: World, one: string, other: string): boolean {
  const dir = join(w.dir, `probe-${one}`);
  mkdirSync(dir);
  writeFileSync(join(dir, one), "");
  try {
    writeFileSync(join(dir, other), "", { flag: "wx" });
    return false;
  } catch {
    return true;
  }
}

for (const [one, other] of [
  ["ς", "σ"],
  ["ﬁle", "file"],
]) {
  test(`attached files ${one} and ${other}: a start that begins and one that is queued leave no run when the file system takes them as one, and write both when it does not`, async (t) => {
    const w = world(t);
    write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }), ".sous/workflows/busy.yaml": holding(w, "go-busy"), ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n" });
    const { client } = await server(t, w);
    const files = [
      { name: one, text: "one\n" },
      { name: other, text: "other\n" },
    ];
    const same = clash(w, one, other);

    const now = client.runs.start({ project: w.projectDir, workflow: "quick", files });
    if (same) {
      await refused(now, 409, `The attached files ${JSON.stringify(one)} and ${JSON.stringify(other)} are one file on this file system, which ignores case or Unicode form here.`);
      assert.deepEqual(runFolders(w), []);
      assert.deepEqual(sousBranches(w), []);
      assert.equal(worktreesOf(w).length, 1);
    } else {
      const { id } = await now;
      assert.equal(readFileSync(join(w.run(id).attached, other), "utf8"), "other\n");
      await w.until("the run to end", () => w.record(id).status === "done");
    }

    const busy = (await client.runs.start({ project: w.projectDir, workflow: "busy" })).id;
    const before = runFolders(w);
    const queued = client.runs.start({ project: w.projectDir, workflow: "quick", files });
    if (same) {
      await refused(queued, 409, `The attached files ${JSON.stringify(one)} and ${JSON.stringify(other)} are one file on this file system, which ignores case or Unicode form here.`);
      assert.deepEqual(runFolders(w), before);
      assert.deepEqual(queueIds(w), []);
    } else {
      const { id, queued: ahead } = await queued;
      assert.deepEqual(ahead, { ahead: 0 });
      assert.equal(readFileSync(join(w.run(id).attached, one), "utf8"), "one\n");
    }
    release(w, "go-busy");
    await w.until("the busy run to end", () => w.record(busy).status === "done");
  });
}
