// How items.json is written (triggers design 4.4, 5 and 11). The run goes into its item's runs
// after the server answered the run request, so a write of items.json that fails leaves the
// delivery's line `started` with its run, and adds a line `error` that names the file and the
// error's code. The file is written whole to a temporary name and then renamed over items.json.
//
// A folder at the temporary name makes the write fail. That works for every user, root too, where
// a folder without write rights would not stop the write. It also proves the temporary name: a
// write in place would not meet the folder, and items.json would change.

import assert from "node:assert/strict";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { queuedAnswer } from "./helpers/engine.js";
import { itemsPath, send, within } from "./helpers/items.js";

test("a write of items.json that fails after the run started keeps the line started, and logs an error naming the file", async () => {
  await within(triggersPart, async (s) => {
    assert.deepEqual(await send(s, "d-1", "tracker:A"), { outcome: "started", run: "run-1" });
    const before = await readFile(itemsPath(s), "utf8");
    await mkdir(`${itemsPath(s)}.${process.pid}.tmp`);
    assert.deepEqual(await send(s, "d-2", "tracker:B"), { outcome: "started", run: "run-2" });
    assert.equal(s.engine.starts.length, 2);
    const [started, error] = (await s.log()).slice(-2);
    assert.equal(started!.outcome, "started");
    assert.equal(started!.delivery, "d-2");
    assert.equal(started!.run, "run-2");
    assert.equal(error!.outcome, "error");
    assert.equal(error!.delivery, "d-2");
    assert.equal(error!.item, "tracker:B");
    assert.equal(error!.run, "run-2");
    assert.ok(String(error!.why).includes(itemsPath(s)), `the error names ${itemsPath(s)}: ${String(error!.why)}`);
    assert.match(String(error!.why), /EISDIR/);
    assert.equal(await readFile(itemsPath(s), "utf8"), before, "items.json is left whole as it was");
  });
});

test("items.json is written to a temporary name and renamed, so each write gives it a new file", async () => {
  await within(triggersPart, async (s) => {
    await send(s, "d-1", "tracker:A");
    const first = (await stat(itemsPath(s))).ino;
    await send(s, "d-2", "tracker:B");
    assert.notEqual((await stat(itemsPath(s))).ino, first, "a rename puts a new file in place");
    const left = (await readdir(join(s.home, "triggers"))).filter((name) => name.startsWith("items.json."));
    assert.deepEqual(left, [], "no temporary file is left");
  });
});

test("a write of items.json that fails after the run was queued keeps the line queued, and logs an error naming the file", async () => {
  await within(triggersPart, async (s) => {
    assert.deepEqual(await send(s, "d-1", "tracker:A"), { outcome: "started", run: "run-1" });
    const before = await readFile(itemsPath(s), "utf8");
    s.engine.answer = (_start, index) => queuedAnswer(`run-${index + 1}`);
    await mkdir(`${itemsPath(s)}.${process.pid}.tmp`);
    assert.deepEqual(await send(s, "d-2", "tracker:B"), { outcome: "queued", run: "run-2" });
    const [queued, error] = (await s.log()).slice(-2);
    assert.equal(queued!.outcome, "queued");
    assert.equal(queued!.delivery, "d-2");
    assert.equal(queued!.run, "run-2");
    assert.equal(error!.outcome, "error");
    assert.equal(error!.delivery, "d-2");
    assert.equal(error!.item, "tracker:B");
    assert.equal(error!.run, "run-2");
    assert.ok(String(error!.why).includes(itemsPath(s)), `the error names ${itemsPath(s)}: ${String(error!.why)}`);
    assert.match(String(error!.why), /EISDIR/);
    assert.equal(await readFile(itemsPath(s), "utf8"), before, "items.json is left whole as it was");
  });
});
