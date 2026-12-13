// Work items (triggers design 4.4 and 5): a delivery whose item already has a run of the same
// trigger that has not ended stops as busy, and its id is not saved as seen. A run has ended when
// the API gives done, failed or stopped, or no longer knows it. ~/.sous/triggers/items.json keeps
// each item with the runs it started, survives a restart, and drops an item whose runs all ended
// and whose latest run started more than 30 days ago, at most once a day from the part's tick. A
// trigger with concurrency sends its runs in a group of its own (4.5, 9.1). sous trigger test
// gives busy too, and writes nothing.

import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TriggerLogLine, TriggerTest } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { queuedAnswer } from "./helpers/engine.js";
import { AT, BEARER, DAY, items, keyOf, lastLine, send, within } from "./helpers/items.js";

test("a second delivery for an item whose run has not ended is busy, names the run, and starts nothing", async () => {
  await within(triggersPart, async (s) => {
    assert.deepEqual(await send(s, "d-1", "tracker:A"), { outcome: "started", run: "run-1" });
    s.engine.statuses.set("run-1", "running");
    assert.deepEqual(await send(s, "d-2", "tracker:A"), { outcome: "busy" });
    assert.equal(s.engine.starts.length, 1);
    const line = await lastLine(s);
    assert.equal(line.outcome, "busy");
    assert.equal(line.delivery, "d-2");
    assert.equal(line.item, "tracker:A");
    assert.equal(line.run, undefined);
    assert.match(String(line.why), /run-1/);
  });
});

test("each status that has not ended keeps the item busy, and each that has ended frees it for a new run", async () => {
  await within(triggersPart, async (s) => {
    let next = 1;
    const at: string[] = [];
    assert.equal((await send(s, `d-${next++}`, "tracker:A")).outcome, "started");
    at.push(s.clock.now.toISOString());
    let run = 1;
    for (const ended of ["done", "failed", "stopped"]) {
      for (const open of ["queued", "running", "waiting", "blocked", "interrupted"]) {
        s.engine.statuses.set(`run-${run}`, open);
        const answer = await send(s, `d-${next++}`, "tracker:A");
        assert.equal(answer.outcome, "busy", `a run that is ${open} holds the item`);
        assert.match(String((await lastLine(s)).why), new RegExp(`run-${run}\\b`));
      }
      s.engine.statuses.set(`run-${run}`, ended);
      s.clock.now = new Date(s.clock.now.getTime() + 60_000);
      const answer = await send(s, `d-${next++}`, "tracker:A");
      run += 1;
      assert.deepEqual(answer, { outcome: "started", run: `run-${run}` }, `a run that is ${ended} has ended`);
      at.push(s.clock.now.toISOString());
    }
    assert.equal(s.engine.starts.length, 4);
    assert.deepEqual((await items(s))?.[keyOf(s)]?.["tracker:A"], [
      { run: "run-1", at: at[0] },
      { run: "run-2", at: at[1] },
      { run: "run-3", at: at[2] },
      { run: "run-4", at: at[3] },
    ]);
  });
});

test("a run the API no longer knows has ended, and a status the API cannot give leaves the item busy", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    assert.deepEqual(await send(s, "d-2", "tracker:A"), { outcome: "started", run: "run-2" }, "run-1 is gone, a 404, so it has ended");
    s.engine.unreadable.add("run-2");
    assert.deepEqual(await send(s, "d-3", "tracker:A"), { outcome: "busy" });
    assert.match(String((await lastLine(s)).why), /run-2/);
    assert.match(String((await lastLine(s)).why), /its status does not read/);
    assert.equal(s.engine.starts.length, 2);
  });
});

test("a start the server refuses adds no run to the item", async () => {
  await within(triggersPart, async (s) => {
    s.engine.answer = () => ({ status: 400, json: { error: "The workflow refuses the input." } });
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "failed");
    assert.equal((await items(s))?.[keyOf(s)]?.["tracker:A"], undefined);
  });
});

test("two deliveries for one item that arrive together never both start a run", async () => {
  await within(triggersPart, async (s) => {
    s.engine.answer = (_start, index) => {
      s.engine.statuses.set(`run-${index + 1}`, "queued");
      return queuedAnswer(`run-${index + 1}`);
    };
    const answers = await Promise.all([send(s, "d-1", "tracker:A"), send(s, "d-2", "tracker:A")]);
    assert.deepEqual(answers.map((answer) => answer.outcome).sort(), ["busy", "queued"]);
    assert.equal(s.engine.starts.length, 1);
  });
});

test("deliveries for different items and deliveries with no item are never busy", async () => {
  await within(triggersPart, async (s) => {
    s.engine.answer = (_start, index) => {
      s.engine.statuses.set(`run-${index + 1}`, "running");
      return { status: 201, json: { id: `run-${index + 1}` } };
    };
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    assert.equal((await send(s, "d-2", "tracker:B")).outcome, "started");
    assert.equal((await send(s, "d-3")).outcome, "started");
    assert.equal((await send(s, "d-4")).outcome, "started");
    assert.equal((await send(s, "d-5", "tracker:A")).outcome, "busy", "the same item is busy");
    assert.equal(s.engine.starts.length, 4);
  });
});

test("a busy delivery's id is not saved as seen, and items.json survives a restart of the part", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    s.engine.statuses.set("run-1", "running");
    assert.equal((await send(s, "d-2", "tracker:A")).outcome, "busy");
    s.engine.statuses.set("run-1", "done");
    assert.deepEqual(await send(s, "d-2", "tracker:A"), { outcome: "started", run: "run-2" }, "d-2 was not seen, so it is no duplicate");
    s.engine.statuses.set("run-2", "running");
    await s.part.stop();

    const again = await triggersPart({ now: () => s.clock.now })({ url: s.engine.url, token: s.engine.token, home: s.home });
    try {
      const answer = await again.hook!({ method: "POST", path: [s.hash, "tracked"], query: new URLSearchParams(), headers: { authorization: `Bearer ${BEARER}` }, body: Buffer.from(JSON.stringify({ id: "d-3", item: "tracker:A" })) });
      assert.deepEqual(answer.json, { outcome: "busy" });
      assert.match(String((await lastLine(s)).why), /run-2/);
    } finally {
      await again.stop();
    }
    assert.equal(s.engine.starts.length, 2);
  });
});

test("a trigger with concurrency sends its runs in a group of its own, and one without sends none", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "c-1", undefined, "capped")).outcome, "started");
    assert.equal((await send(s, "t-1", "tracker:A", "tracked")).outcome, "started");
    const [capped, tracked] = s.engine.starts;
    assert.deepEqual(capped!.group, { name: `trigger:${s.hash}#capped`, cap: 2 });
    assert.equal(capped!.tags?.["sous.trigger"], `${s.hash}#capped`, "the group's name holds the tag's value");
    assert.equal(tracked!.group, undefined);
  });
});

/** Every file under the home with its size and modification time. */
async function snapshot(home: string): Promise<string[]> {
  const entries = await readdir(home, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Promise.all(files.sort().map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`));
}

test("sous trigger test gives busy for an item whose run has not ended, and writes nothing", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    s.engine.statuses.set("run-1", "waiting");
    const before = await snapshot(s.home);
    const delivery = { id: "x-1", source: "webhook", kind: "webhook", item: "tracker:A", at: AT.toISOString(), raw: {} };
    const shown = (await s.call("POST", ["test"], { body: { project: s.project, name: "tracked", delivery } })).json as TriggerTest;
    assert.equal(shown.outcome, "busy");
    assert.match(String(shown.why), /run-1/);
    s.engine.statuses.set("run-1", "done");
    const free = (await s.call("POST", ["test"], { body: { project: s.project, name: "tracked", delivery } })).json as TriggerTest;
    assert.equal(free.outcome, "started");
    assert.deepEqual(await snapshot(s.home), before);
    assert.equal(s.engine.starts.length, 1);
  });
});

test("an older run of the item that works again keeps the item busy, though the newer one ended", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    s.engine.statuses.set("run-1", "done");
    assert.deepEqual(await send(s, "d-2", "tracker:A"), { outcome: "started", run: "run-2" });
    s.engine.statuses.set("run-1", "running");
    s.engine.statuses.set("run-2", "stopped");
    assert.deepEqual(await send(s, "d-3", "tracker:A"), { outcome: "busy" });
    assert.match(String((await lastLine(s)).why), /run-1\b/);
  });
});

test("a run of one trigger never makes another trigger's delivery on the same item busy", async () => {
  await within(triggersPart, async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A", "tracked")).outcome, "started");
    s.engine.statuses.set("run-1", "running");
    assert.deepEqual(await send(s, "o-1", "tracker:A", "other"), { outcome: "started", run: "run-2" });
    s.engine.statuses.set("run-2", "running");
    assert.equal((await send(s, "d-2", "tracker:A", "tracked")).outcome, "busy", "each trigger's own run still holds the item");
  });
});

test("the tick drops an item whose runs all ended and whose latest run started more than 30 days ago", async () => {
  await within(triggersPart, async (s) => {
    const start = s.clock.now;
    /** Sends a delivery for the item, which must start a run, and gives the run. */
    const started = async (id: string, item: string) => {
      const answer = await send(s, id, item);
      assert.ok(answer.run, `${id} starts a run`);
      return answer.run;
    };
    const oldEnded = await started("d-1", "tracker:old-ended");
    const oldRunning = await started("d-2", "tracker:old-running");
    const olderOpen = await started("d-3", "tracker:older-open");
    s.engine.statuses.set(olderOpen, "done");
    const newerEnded = await started("d-4", "tracker:older-open");
    const bothFirst = await started("d-5", "tracker:both-ended");
    s.engine.statuses.set(bothFirst, "done");
    const bothSecond = await started("d-6", "tracker:both-ended");
    const firstOfRecent = await started("d-7", "tracker:latest-recent");
    s.engine.statuses.set(firstOfRecent, "done");
    s.clock.now = new Date(start.getTime() + 2 * DAY);
    const recent = await started("d-8", "tracker:recent-ended");
    s.clock.now = new Date(start.getTime() + 5 * DAY);
    const latestOfRecent = await started("d-9", "tracker:latest-recent");
    for (const run of [oldEnded, newerEnded, bothSecond, latestOfRecent]) s.engine.statuses.set(run!, "done");
    s.engine.statuses.set(recent!, "failed");
    s.engine.statuses.set(oldRunning!, "running");
    s.engine.statuses.set(olderOpen!, "running");

    s.clock.now = new Date(start.getTime() + 31 * DAY);
    await s.part.tick!();
    await s.part.stop();
    assert.deepEqual(Object.keys((await items(s))?.[keyOf(s)] ?? {}).sort(), ["tracker:latest-recent", "tracker:old-running", "tracker:older-open", "tracker:recent-ended"]);
  });
});

test("the tick looks for old items at most once a day", async () => {
  await within(triggersPart, async (s) => {
    const start = s.clock.now;
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    s.engine.statuses.set("run-1", "running");
    let reads = 0;
    s.engine.beforeStatus = async () => {
      reads += 1;
    };
    for (const after of [31 * DAY, 31 * DAY + 60 * 60_000, 32 * DAY - 60_000, 32 * DAY]) {
      s.clock.now = new Date(start.getTime() + after);
      await s.part.tick!();
    }
    await s.part.stop();
    assert.equal(reads, 2, "the ticks at day 31 and day 32 read run-1, and the ones between do not");
    assert.deepEqual(Object.keys((await items(s))?.[keyOf(s)] ?? {}), ["tracker:A"]);
  });
});
