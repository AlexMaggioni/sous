// Work items (triggers design 4.4 and 5): a delivery whose item already has a run of the same
// trigger that has not ended stops as busy, and its id is not saved as seen. A run has ended when
// the API gives done, failed or stopped, or no longer knows it. ~/.sous/triggers/items.json keeps
// each item with the runs it started, survives a restart, and drops an item whose runs all ended
// and whose latest run started more than 30 days ago. A trigger with concurrency sends its runs in
// a group of its own (4.5, 9.1). sous trigger test gives busy too, and writes nothing.

import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TriggerLogLine, TriggerTest } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";

const BEARER = "bearer-items-5c1e";
const DAY = 24 * 60 * 60_000;
const AT = new Date("2027-01-04T10:00:30.000Z");

const FILE = `triggers:
  tracked:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.id }}"
      item: "{{ raw.item }}"
    workflow: implement-ticket
  capped:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.id }}"
    workflow: implement-ticket
    concurrency: 2
`;

/** Runs the body on a fresh setup with the tracked and capped triggers on, then closes it. */
async function within(body: (s: Setup) => Promise<void>): Promise<void> {
  const s = await setup(triggersPart, FILE, AT);
  try {
    await s.secrets(`HOOK_BEARER=${BEARER}\n`);
    await s.call("POST", ["on"], { body: { project: s.project, all: true } });
    await body(s);
  } finally {
    await s.close();
  }
}

/** Sends a delivery to a trigger's hook, with the id and the item given, and gives the hook's answer. */
async function send(s: Setup, id: string, item?: string, trigger = "tracked"): Promise<{ outcome: string; run?: string }> {
  const answer = await s.hook([s.hash, trigger], { headers: { authorization: `Bearer ${BEARER}` }, body: JSON.stringify(item === undefined ? { id } : { id, item }) });
  assert.equal(answer.status, 202);
  return answer.json as { outcome: string; run?: string };
}

/** The last line of the delivery log. */
async function lastLine(s: Setup): Promise<Record<string, unknown>> {
  return (await s.log()).at(-1)!;
}

/** items.json as JSON, or undefined when it does not exist. */
async function items(s: Setup): Promise<Record<string, Record<string, Array<{ run: string; at: string }>>> | undefined> {
  const text = await readFile(join(s.home, "triggers", "items.json"), "utf8").catch(() => undefined);
  return text === undefined ? undefined : JSON.parse(text);
}

/** The key of a trigger of the setup's project. */
const keyOf = (s: Setup, trigger = "tracked") => `${s.hash}-${trigger}`;

test("a second delivery for an item whose run has not ended is busy, names the run, and starts nothing", async () => {
  await within(async (s) => {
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
  await within(async (s) => {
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
  await within(async (s) => {
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    assert.deepEqual(await send(s, "d-2", "tracker:A"), { outcome: "started", run: "run-2" }, "run-1 is gone, a 404, so it has ended");
    s.engine.unreadable.add("run-2");
    assert.deepEqual(await send(s, "d-3", "tracker:A"), { outcome: "busy" });
    assert.match(String((await lastLine(s)).why), /run-2/);
    assert.equal(s.engine.starts.length, 2);
  });
});

test("a start the server refuses adds no run to the item", async () => {
  await within(async (s) => {
    s.engine.answer = () => ({ status: 400, json: { error: "The workflow refuses the input." } });
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "failed");
    assert.equal((await items(s))?.[keyOf(s)]?.["tracker:A"], undefined);
  });
});

test("two deliveries for one item that arrive together never both start a run", async () => {
  await within(async (s) => {
    s.engine.answer = (_start, index) => {
      s.engine.statuses.set(`run-${index + 1}`, "queued");
      return { status: 201, json: { id: `run-${index + 1}`, status: "queued" } };
    };
    const answers = await Promise.all([send(s, "d-1", "tracker:A"), send(s, "d-2", "tracker:A")]);
    assert.deepEqual(answers.map((answer) => answer.outcome).sort(), ["busy", "queued"]);
    assert.equal(s.engine.starts.length, 1);
  });
});

test("deliveries for different items and deliveries with no item are never busy", async () => {
  await within(async (s) => {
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
  await within(async (s) => {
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
  await within(async (s) => {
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
  await within(async (s) => {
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

test("an item whose runs all ended and whose latest run started more than 30 days ago is dropped", async () => {
  await within(async (s) => {
    const start = s.clock.now;
    assert.equal((await send(s, "d-1", "tracker:old-ended")).outcome, "started");
    assert.equal((await send(s, "d-2", "tracker:old-running")).outcome, "started");
    s.clock.now = new Date(start.getTime() + 2 * DAY);
    assert.equal((await send(s, "d-3", "tracker:recent-ended")).outcome, "started");
    s.engine.statuses.set("run-1", "done");
    s.engine.statuses.set("run-2", "running");
    s.engine.statuses.set("run-3", "failed");
    s.clock.now = new Date(start.getTime() + 31 * DAY);
    const line = (await s.call("POST", ["fire"], { body: { project: s.project, name: "tracked", delivery: { id: "d-4", source: "webhook", kind: "webhook", item: "tracker:new", at: s.clock.now.toISOString(), raw: {} } } })).json as TriggerLogLine;
    assert.equal(line.outcome, "started");
    assert.deepEqual(Object.keys((await items(s))?.[keyOf(s)] ?? {}).sort(), ["tracker:new", "tracker:old-running", "tracker:recent-ended"]);
  });
});
