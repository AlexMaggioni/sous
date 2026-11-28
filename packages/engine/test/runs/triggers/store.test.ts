import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { bootId } from "../../../src/process-alive.js";
import {
  addMarker,
  appendTriggerLog,
  keyHash,
  markers,
  readCursor,
  readRequests,
  readTriggerLog,
  releaseTriggerLock,
  removeCursor,
  removeMarker,
  removeRequest,
  takeTriggerLock,
  triggerLockHolder,
  writeCursor,
  writeRequest,
} from "../../../src/runs/triggers/store.js";
import { testHome } from "../../../src/testing.js";

// The files around the claims: the lock a round holds, the markers of claims that need a start,
// the cursors, an agent's requests and the log for people.

const EARLIER_BOOT = "00000000-0000-0000-0000-000000000000";

describe("the trigger lock", () => {
  it("lets one holder in, and is free again once given back", () => {
    const { paths } = testHome();
    const token = takeTriggerLock(paths);
    assert.ok(token);
    assert.equal(takeTriggerLock(paths), undefined, "a live holder keeps it");
    assert.equal(triggerLockHolder(paths), process.pid);
    releaseTriggerLock(paths, "someone else's token");
    assert.equal(triggerLockHolder(paths), process.pid, "a wrong token gives nothing back");
    releaseTriggerLock(paths, token);
    assert.equal(triggerLockHolder(paths), undefined);
    assert.ok(takeTriggerLock(paths));
  });

  it("is taken over from a holder that died or ran before the reboot", () => {
    const { paths } = testHome();
    const file = join(paths.home, "triggers", "lock");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: process.pid, boot: EARLIER_BOOT, token: "old", since: "" }));
    assert.equal(triggerLockHolder(paths), undefined);
    assert.ok(takeTriggerLock(paths));
    writeFileSync(file, JSON.stringify({ pid: 2 ** 22 + 17, boot: bootId(), token: "dead", since: "" }));
    assert.ok(takeTriggerLock(paths), "a pid no process has");
  });

  it("is taken over when it stayed empty, as a power cut right after its create leaves it", () => {
    const { paths } = testHome();
    const file = join(paths.home, "triggers", "lock");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "");
    assert.equal(takeTriggerLock(paths), undefined, "a lock that just appeared is being written");
    const old = new Date(Date.now() - 60_000);
    utimesSync(file, old, old);
    assert.ok(takeTriggerLock(paths), "one that stayed empty is a leftover");
    writeFileSync(file, '{"pid":');
    utimesSync(file, old, old);
    assert.ok(takeTriggerLock(paths), "a torn one too");
  });

  it("is taken over by one process at a time: a takeover under way keeps a second out", () => {
    const { paths } = testHome();
    const file = join(paths.home, "triggers", "lock");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: 2 ** 22 + 17, boot: bootId(), token: "dead", since: "" }));
    writeFileSync(`${file}.takeover`, JSON.stringify({ pid: process.pid, boot: bootId(), token: "takeover", since: "" }));
    assert.equal(takeTriggerLock(paths), undefined, "a live process takes it over now");
    writeFileSync(`${file}.takeover`, JSON.stringify({ pid: 2 ** 22 + 17, boot: bootId(), token: "takeover", since: "" }));
    assert.equal(takeTriggerLock(paths), undefined, "the call that finds a dead takeover clears it");
    assert.equal(existsSync(`${file}.takeover`), false);
    assert.ok(takeTriggerLock(paths), "and the next takes the lock");
    assert.equal(existsSync(`${file}.takeover`), false, "no guard stays");
  });
});

describe("the markers", () => {
  it("name the keys whose claims need a start, and go when removed", () => {
    const { paths } = testHome();
    assert.deepEqual(markers(paths), []);
    addMarker(paths, "github/pull/1", "2026-11-26T10:00:00.000Z");
    addMarker(paths, "github/pull/2", "2026-11-26T10:00:01.000Z");
    const found = markers(paths).sort((a, b) => a.at!.localeCompare(b.at!));
    assert.deepEqual(found, [
      { hash: keyHash("github/pull/1"), key: "github/pull/1", at: "2026-11-26T10:00:00.000Z" },
      { hash: keyHash("github/pull/2"), key: "github/pull/2", at: "2026-11-26T10:00:01.000Z" },
    ]);
    removeMarker(paths, keyHash("github/pull/1"));
    assert.deepEqual(markers(paths).map((m) => m.key), ["github/pull/2"]);
  });
});

describe("a cursor", () => {
  it("reads back, and goes when the trigger is turned off", () => {
    const { paths } = testHome();
    assert.equal(readCursor(paths, "review-1a2b"), undefined);
    writeCursor(paths, "review-1a2b", { cursor: { since: "2026-11-26T10:00:00Z" }, failures: 0, lastGood: "2026-11-26T10:00:05.000Z" });
    assert.deepEqual(readCursor(paths, "review-1a2b")?.cursor, { since: "2026-11-26T10:00:00Z" });
    removeCursor(paths, "review-1a2b");
    assert.equal(readCursor(paths, "review-1a2b"), undefined);
  });
});

describe("a request to turn a trigger on", () => {
  it("replaces the one before it, and goes when the person answers", () => {
    const { paths } = testHome();
    writeRequest(paths, "review-1a2b", { trigger: "review-1a2b", n: 1 });
    writeRequest(paths, "review-1a2b", { trigger: "review-1a2b", n: 2 });
    assert.deepEqual(readRequests(paths), [{ trigger: "review-1a2b", n: 2 }]);
    assert.equal(removeRequest(paths, "review-1a2b"), true);
    assert.equal(removeRequest(paths, "review-1a2b"), false);
    assert.deepEqual(readRequests(paths), []);
  });
});

describe("the trigger log", () => {
  it("hides credentials and cuts the reason to 1,000 bytes", () => {
    const { paths } = testHome();
    appendTriggerLog(paths, { at: "2026-11-26T10:00:00.000Z", decision: "failed", trigger: "t", why: `401 for token ghp_${"a".repeat(36)}` });
    appendTriggerLog(paths, { at: "2026-11-26T10:00:01.000Z", decision: "ignored", key: "k/1", why: "é".repeat(2000) });
    const [first, second] = readTriggerLog(paths);
    assert.ok(!first!.why!.includes("ghp_aaaa"), first!.why);
    assert.ok(Buffer.byteLength(second!.why!) <= 1000);
    assert.equal(second!.key, "k/1");
  });
});
