// The dispatcher of createDispatcher, against a queue in memory and working counts the test sets:
// claims and their release, the queue's order and its front, which entries a look begins, the
// caps, and what happens when a begin settles.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher, type DispatcherOptions, type Entry, type Group, type Queue } from "../src/index.js";

/** A queue in memory. It adds what it is given, twice if asked, so the dispatcher's own check shows. */
function memoryQueue(start: Entry[] = []): Queue {
  const entries = [...start];
  return {
    add(entry, front) {
      if (front) entries.unshift(entry);
      else entries.push(entry);
    },
    list: () => [...entries],
    remove(id) {
      const index = entries.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      entries.splice(index, 1);
      return true;
    },
  };
}

/** The group `name` with the cap `cap`. */
const group = (name: string, cap: number): Group => ({ name, cap });

/** An entry with the id `id` in `groups`. */
const entry = (id: string, ...groups: Group[]): Entry => ({ id, groups, at: "2026-12-13T10:00:00.000Z" });

/** The ids of entries. */
const ids = (entries: Entry[]) => entries.map((each) => each.id);

/** Lets the promises that settled run their handlers. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * A dispatcher on a memory queue. `working` holds each group's count, as the run store would give
 * it. Each begin is recorded in `begun` and waits until the test settles it through `pending`.
 */
function setup(options: { queue?: Entry[]; failures?: boolean; begin?: (id: string) => Promise<void> } = {}) {
  const working = new Map<string, number>();
  const begun: string[] = [];
  const pending = new Map<string, { resolve(): void; reject(error: unknown): void }>();
  const failures: [string, unknown][] = [];
  const queue = memoryQueue(options.queue);
  const given: DispatcherOptions = {
    queue,
    working: (name) => working.get(name) ?? 0,
    begin:
      options.begin ??
      ((id) => {
        begun.push(id);
        return new Promise<void>((resolve, reject) => pending.set(id, { resolve, reject }));
      }),
  };
  if (options.failures !== false) given.onFailure = (id, error) => failures.push([id, error]);
  const dispatcher = createDispatcher(given);
  return { dispatcher, queue, working, begun, pending, failures };
}

test("a claim within the caps holds a slot in each group, and a claim past a cap is refused", () => {
  const { dispatcher, working } = setup();
  working.set("project:/p", 1);
  assert.ok(dispatcher.claim([group("project:/p", 2), group("trigger:a", 1)]));
  assert.equal(dispatcher.claim([group("project:/p", 2)]), undefined, "one working and one held fill a cap of 2");
  assert.equal(dispatcher.claim([group("project:/q", 3), group("trigger:a", 1)]), undefined, "the trigger's one slot is held");
  assert.ok(dispatcher.claim([group("project:/q", 3), group("trigger:b", 1)]), "other groups are free");
});

test("a refused claim holds no slot in its free groups", () => {
  const { dispatcher, working } = setup();
  working.set("trigger:a", 1);
  assert.equal(dispatcher.claim([group("project:/p", 1), group("trigger:a", 1)]), undefined);
  assert.ok(dispatcher.claim([group("project:/p", 1)]));
});

test("a claim is refused while a queued entry shares one of its groups", () => {
  const { dispatcher } = setup();
  dispatcher.enqueue(entry("a", group("project:/p", 5), group("trigger:a", 5)), false);
  assert.equal(dispatcher.claim([group("project:/p", 5)]), undefined, "the project has free slots, but a has waited longer");
  assert.equal(dispatcher.claim([group("trigger:a", 5)]), undefined);
  assert.ok(dispatcher.claim([group("project:/q", 5)]), "no queued entry is in project:/q");
  assert.equal(dispatcher.remove("a"), true);
  assert.ok(dispatcher.claim([group("project:/p", 5)]), "the queue holds nothing of project:/p any more");
});

test("release frees the claim's slots once, and a second call does nothing", () => {
  const { dispatcher } = setup();
  const first = dispatcher.claim([group("project:/p", 2)]);
  assert.ok(dispatcher.claim([group("project:/p", 2)]));
  assert.equal(dispatcher.claim([group("project:/p", 2)]), undefined);
  assert.ok(first);
  first.release();
  first.release();
  assert.ok(dispatcher.claim([group("project:/p", 2)]), "the first release freed one slot");
  assert.equal(dispatcher.claim([group("project:/p", 2)]), undefined, "the second release freed nothing");
});

test("the queue keeps the order of requests, the front goes first, and an id is queued once", () => {
  const { dispatcher } = setup();
  const p = group("project:/p", 1);
  dispatcher.enqueue(entry("a", p), false);
  dispatcher.enqueue(entry("b", p), false);
  dispatcher.enqueue(entry("c", p), true);
  dispatcher.enqueue(entry("a", p), true);
  dispatcher.enqueue(entry("b", p), false);
  assert.deepEqual(ids(dispatcher.queued()), ["c", "a", "b"]);
  assert.equal(dispatcher.remove("a"), true);
  assert.equal(dispatcher.remove("a"), false);
  assert.deepEqual(ids(dispatcher.queued()), ["c", "b"]);
});

test("a look begins the entries in order, counting the slots of the ones it began", async () => {
  const { dispatcher, begun } = setup();
  const p = group("project:/p", 2);
  for (const id of ["a", "b", "c"]) dispatcher.enqueue(entry(id, p), false);
  await dispatcher.look();
  assert.deepEqual(begun, ["a", "b"]);
  assert.deepEqual(ids(dispatcher.queued()), ["c"]);
});

test("a look counts the slots claims hold and the runs that work", async () => {
  const { dispatcher, working, begun } = setup();
  working.set("project:/p", 1);
  const p = group("project:/p", 3);
  const held = dispatcher.claim([p]);
  dispatcher.enqueue(entry("a", p), false);
  dispatcher.enqueue(entry("b", p), false);
  await dispatcher.look();
  assert.deepEqual(begun, ["a"], "one works, one is claimed, so one slot of three is left");
  held?.release();
  await dispatcher.look();
  assert.deepEqual(begun, ["a", "b"]);
});

test("an entry that waits for its own group does not hold back an entry of another group", async () => {
  const { dispatcher, working, begun } = setup();
  const p = group("project:/p", 3);
  working.set("trigger:a", 1);
  dispatcher.enqueue(entry("a1", p, group("trigger:a", 1)), false);
  dispatcher.enqueue(entry("b1", p, group("trigger:b", 1)), false);
  dispatcher.enqueue(entry("a2", p, group("trigger:a", 1)), false);
  dispatcher.enqueue(entry("run", p), false);
  await dispatcher.look();
  assert.deepEqual(begun, ["b1", "run"]);
  assert.deepEqual(ids(dispatcher.queued()), ["a1", "a2"]);
});

test("first in, first out holds within each of two groups", async () => {
  const { dispatcher, working, begun } = setup();
  const p = group("project:/p", 10);
  const a = group("trigger:a", 1);
  const b = group("trigger:b", 1);
  working.set("trigger:a", 1);
  working.set("trigger:b", 1);
  for (const [id, trigger] of [["a1", a], ["b1", b], ["a2", a], ["b2", b], ["a3", a]] as const) {
    dispatcher.enqueue(entry(id, p, trigger), false);
  }
  await dispatcher.look();
  assert.deepEqual(begun, []);
  working.set("trigger:b", 0);
  await dispatcher.look();
  assert.deepEqual(begun, ["b1"]);
  working.set("trigger:b", 1);
  working.set("trigger:a", 0);
  await dispatcher.look();
  assert.deepEqual(begun, ["b1", "a1"]);
  assert.deepEqual(ids(dispatcher.queued()), ["a2", "b2", "a3"]);
});

test("an entry never begins before an earlier entry that waits for one of its groups", async () => {
  // The first check of project:/p finds it full, and the count drops before the next check, as
  // when a run ends during a look. The later entry still waits its turn.
  const counts = [1];
  const begun: string[] = [];
  const p = group("project:/p", 1);
  const dispatcher = createDispatcher({
    queue: memoryQueue([entry("first", p), entry("second", p)]),
    working: () => counts.shift() ?? 0,
    begin: async (id) => void begun.push(id),
  });
  await dispatcher.look();
  assert.deepEqual(begun, [], "second waits behind first");
  await dispatcher.look();
  assert.deepEqual(begun, ["first"]);
});

test("a group's cap is the one the latest entry or claim naming it gave", async () => {
  const { dispatcher, working, begun } = setup();
  working.set("trigger:a", 1);
  dispatcher.enqueue(entry("a1", group("trigger:a", 1)), false);
  await dispatcher.look();
  assert.deepEqual(begun, []);
  dispatcher.enqueue(entry("a2", group("trigger:a", 2)), false);
  await dispatcher.look();
  assert.deepEqual(begun, ["a1"], "a2 raised the cap to 2, which a1 then fills");
  assert.equal(dispatcher.claim([group("trigger:a", 3)]), undefined, "a2 is still queued in trigger:a");
  dispatcher.remove("a2");
  assert.ok(dispatcher.claim([group("trigger:a", 3)]), "the claim raised the cap to 3");
  assert.equal(dispatcher.claim([group("trigger:a", 1)]), undefined, "the claim lowered the cap to 1");
});

test("a cap below 1 counts as 1", () => {
  const { dispatcher } = setup();
  assert.ok(dispatcher.claim([group("trigger:a", 0)]));
  assert.equal(dispatcher.claim([group("trigger:a", 0)]), undefined);
  assert.ok(dispatcher.claim([group("trigger:b", -2)]));
  assert.equal(dispatcher.claim([group("trigger:b", -2)]), undefined);
});

test("entries already queued when the dispatcher is made use the caps they carry", async () => {
  const { dispatcher, begun } = setup({ queue: [entry("a1", group("trigger:a", 2)), entry("a2", group("trigger:a", 2)), entry("a3", group("trigger:a", 2))] });
  await dispatcher.look();
  assert.deepEqual(begun, ["a1", "a2"]);
});

test("begin is called once per entry, even with looks asked for at the same time", async () => {
  const { dispatcher, begun } = setup();
  const p = group("project:/p", 2);
  for (const id of ["a", "b", "c"]) dispatcher.enqueue(entry(id, p), false);
  await Promise.all([dispatcher.look(), dispatcher.look(), dispatcher.look()]);
  assert.deepEqual(begun, ["a", "b"]);
});

test("a look asked for while a look runs runs once more after it, not inside it", async () => {
  let depth = 0;
  let deepest = 0;
  const begun: string[] = [];
  const later: Promise<void>[] = [];
  const { dispatcher } = setup({
    begin(id) {
      depth += 1;
      deepest = Math.max(deepest, depth);
      begun.push(id);
      if (id === "a") {
        dispatcher.enqueue(entry("c", group("project:/c", 1)), false);
        later.push(dispatcher.look());
        later.push(dispatcher.look());
      }
      depth -= 1;
      return new Promise<void>(() => {});
    },
  });
  dispatcher.enqueue(entry("a", group("project:/a", 1)), false);
  dispatcher.enqueue(entry("b", group("project:/b", 1)), false);
  await dispatcher.look();
  await Promise.all(later);
  assert.equal(deepest, 1, "no begin ran inside another");
  assert.deepEqual(begun, ["a", "b", "c"]);
});

test("a begin that resolves frees its slots, since the store counts the run from then on", async () => {
  const { dispatcher, pending } = setup();
  dispatcher.enqueue(entry("a", group("project:/p", 1)), false);
  await dispatcher.look();
  assert.equal(dispatcher.claim([group("project:/p", 1)]), undefined, "a holds the slot while it begins");
  pending.get("a")?.resolve();
  await settle();
  assert.ok(dispatcher.claim([group("project:/p", 1)]));
});

test("a begin that rejects frees its slots, and the failure callback hears it", async () => {
  const { dispatcher, pending, failures } = setup();
  dispatcher.enqueue(entry("a", group("project:/p", 1)), false);
  await dispatcher.look();
  const error = new Error("the fetch failed");
  pending.get("a")?.reject(error);
  await settle();
  assert.deepEqual(failures, [["a", error]]);
  assert.ok(dispatcher.claim([group("project:/p", 1)]));
});

test("a begin that throws at once is a failure too, and the look goes on", async () => {
  const failures: [string, unknown][] = [];
  const begun: string[] = [];
  const error = new Error("no such run");
  const queue = memoryQueue([entry("a", group("project:/p", 1)), entry("b", group("project:/q", 1))]);
  const dispatcher = createDispatcher({
    queue,
    working: () => 0,
    begin(id) {
      begun.push(id);
      if (id === "a") throw error;
      return Promise.resolve();
    },
    onFailure: (id, reason) => failures.push([id, reason]),
  });
  await dispatcher.look();
  await settle();
  assert.deepEqual(begun, ["a", "b"]);
  assert.deepEqual(failures, [["a", error]]);
  assert.ok(dispatcher.claim([group("project:/p", 1)]));
});

test("a rejection with no failure callback frees the slots and escapes nowhere", async () => {
  const escaped: unknown[] = [];
  const hear = (reason: unknown) => escaped.push(reason);
  process.on("unhandledRejection", hear);
  try {
    const { dispatcher, pending } = setup({ failures: false });
    dispatcher.enqueue(entry("a", group("project:/p", 1)), false);
    await dispatcher.look();
    pending.get("a")?.reject(new Error("the fetch failed"));
    await settle();
    await settle();
    assert.deepEqual(escaped, []);
    assert.ok(dispatcher.claim([group("project:/p", 1)]));
  } finally {
    process.off("unhandledRejection", hear);
  }
});

test("an entry an earlier begin took out of the queue is not begun", async () => {
  const begun: string[] = [];
  const { dispatcher } = setup({
    begin(id) {
      begun.push(id);
      if (id === "a") dispatcher.remove("b");
      return new Promise<void>(() => {});
    },
  });
  dispatcher.enqueue(entry("a", group("project:/p", 5)), false);
  dispatcher.enqueue(entry("b", group("project:/p", 5)), false);
  await dispatcher.look();
  assert.deepEqual(begun, ["a"]);
});

test("a look whose queue fails rejects with the error, and the next look runs", async () => {
  const begun: string[] = [];
  const error = new Error("the queue file is unreadable");
  const queue = memoryQueue([entry("a", group("project:/p", 1))]);
  let broken = true;
  const dispatcher = createDispatcher({
    queue: {
      ...queue,
      list() {
        if (broken) throw error;
        return queue.list();
      },
    },
    working: () => 0,
    begin: async (id) => void begun.push(id),
  });
  await assert.rejects(dispatcher.look(), error);
  broken = false;
  await dispatcher.look();
  assert.deepEqual(begun, ["a"]);
});
