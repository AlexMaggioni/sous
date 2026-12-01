// The note sous steers into a parent that waits inside its turn (DESIGN "Children", "The queue").
// A turn that reported working and still runs, such as one that sleeps on Codex's clock.sleep,
// hears once that a message waits, through the steering board as a person's `sous tell` would. The
// message stays in the queue, and the next turn delivers it, once, with its row. A turn whose last
// report is not working hears nothing, and neither does a turn that heard the note already. The
// note is not a message: the queue never holds it and no row delivers it. WORDS.started tells a
// parent to end its turn with a working report rather than wait for a child.
//
// The steps run on the fake programs with the run's endpoint open, with the run's queue and child
// lines on files of their own. A rule's sleep keeps the lead's turn running after its calls, until
// a message reaches it (Claude Code reads it after a tool call, Codex's turn/steer wakes it).

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import type { QueueStore, SentMessage } from "../src/protocol/queue.js";
import { WORDS } from "../src/protocol/words.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import type { ActivityEntry, ActivityStep } from "../src/steps/activity.js";
import { SteeringBoard, type TellTarget } from "../src/steps/steering.js";
import { createWaitingNotes, withHeard } from "../src/steps/waiting-note.js";
import { by, childStores, done, from, rowsOf, start, working } from "./helpers/children.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const base = mkdtempSync(join(tmpdir(), "sous-waiting-note-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

const LEAD: SessionRef = { scope: "run-1", key: "lead", label: "lead" };
const OTHER: SessionRef = { scope: "run-1", key: "reviewer", label: "reviewer" };
const CALL = { scope: "run-1", callIndex: 3, label: "lead" };

/** A board that keeps each tell it gets. */
function stubBoard() {
  const told: Array<{ target: TellTarget; text: string; id: string }> = [];
  return {
    told,
    tell: async (target: TellTarget, text: string, id: string) => {
      told.push({ target, text, id });
      return [];
    },
  };
}

describe("the waiting note's rules", () => {
  it("a turn that reported working hears once that a message waits, as a tell to its own call", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    const turn = notes.begin(LEAD, CALL);
    turn.reported("working");
    notes.queued(LEAD);
    assert.equal(board.told.length, 1);
    assert.deepEqual(board.told[0]!.target, { label: "lead", scope: "run-1", callIndex: 3 });
    assert.equal(board.told[0]!.text, WORDS.messageWaits);
  });

  it("a turn with no report yet hears nothing", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    notes.begin(LEAD, CALL);
    notes.queued(LEAD);
    assert.deepEqual(board.told, []);
  });

  it("a turn whose last report is done hears nothing, also after an earlier working one", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    const turn = notes.begin(LEAD, CALL);
    turn.reported("done");
    notes.queued(LEAD);
    const again = createWaitingNotes(board).begin(LEAD, CALL);
    again.reported("working");
    again.reported("done");
    assert.deepEqual(board.told, []);
  });

  it("a second message in the same turn steers nothing more", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    notes.begin(LEAD, CALL).reported("working");
    notes.queued(LEAD);
    notes.queued(LEAD);
    assert.equal(board.told.length, 1);
  });

  it("a message that came before the working report steers once the turn reports working", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    const turn = notes.begin(LEAD, CALL);
    notes.queued(LEAD);
    assert.deepEqual(board.told, []);
    turn.reported("working");
    assert.equal(board.told.length, 1);
    turn.reported("working");
    assert.equal(board.told.length, 1, "a second working report steers nothing more");
  });

  it("a message to another session steers nothing, and an ended turn hears nothing", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    const turn = notes.begin(LEAD, CALL);
    turn.reported("working");
    notes.queued(OTHER);
    assert.deepEqual(board.told, []);
    turn.end();
    notes.queued(LEAD);
    assert.deepEqual(board.told, []);
  });

  it("the session's next turn may hear the note again", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    const first = notes.begin(LEAD, CALL);
    first.reported("working");
    notes.queued(LEAD);
    first.end();
    const next = notes.begin(LEAD, { ...CALL, callIndex: 4 });
    next.reported("working");
    notes.queued(LEAD);
    assert.deepEqual(
      board.told.map((tell) => tell.target.callIndex),
      [3, 4],
    );
  });

  it("a turn with no call on the board is never steered", () => {
    const board = stubBoard();
    const notes = createWaitingNotes(board);
    notes.begin(LEAD, undefined).reported("working");
    notes.queued(LEAD);
    assert.deepEqual(board.told, []);
  });

  it("the queue tells each recipient of a fresh message, and not again for one stored again after its delivery", () => {
    const heard: string[] = [];
    const queue = withHeard(openMessageStore(join(base, `heard-${++files}.jsonl`)), (to) => heard.push(to.label));
    const sent: SentMessage = { id: "m1", from: { kind: "person" }, to: [LEAD, OTHER], text: "Look at calc.js." };
    queue.append(sent);
    assert.deepEqual(heard, ["lead", "reviewer"]);
    queue.delivered(["m1/0", "m1/1"]);
    queue.append(sent);
    assert.deepEqual(heard, ["lead", "reviewer"], "a message delivered already is not heard again");
  });

  it("WORDS.started tells the parent to end its turn with a working report, not to wait or sleep", () => {
    const text = WORDS.started("tester");
    assert.ok(text.includes("tester"), text);
    assert.ok(text.includes("mcp__sous__report"), text);
    assert.ok(text.includes('"working"'), text);
    assert.match(text, /\bsleep\b/, text);
  });
});

/** The run's queue and child lines on files of their own, with the time of each message the queue stored. */
function timedStores() {
  const s = childStores(base, ++files);
  const appended: Array<{ label: string; at: number }> = [];
  const queue: QueueStore = {
    append: (message) => {
      const stored = s.queue.append(message);
      for (const one of stored) appended.push({ label: one.from.kind === "person" ? "person" : one.from.session.label, at: Date.now() });
      return stored;
    },
    undelivered: (to) => s.queue.undelivered(to),
    delivered: (ids) => s.queue.delivered(ids),
  };
  return { ...s, queue, appended };
}

/** Every line the fakes logged, in order. */
const logOf = (dir: string): Array<Record<string, unknown>> => {
  const log = join(dir, "fake.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
};

/**
 * The steer lines of the waiting note, the notes they carry by id, and the sleep lines of the turns
 * whose prompt has this text. Claude Code logs a steered message once queued and once read.
 */
function noteLines(dir: string, prompt: string) {
  const lines = logOf(dir);
  const steers = lines.filter((line) => (line.steer as { text?: string } | undefined)?.text === WORDS.messageWaits);
  return {
    steers,
    notes: new Set(steers.map((line) => (line.steer as { id?: string }).id)),
    sleeps: lines.filter((line) => line.sleep !== undefined && String(line.turnPrompt ?? "").includes(prompt)) as Array<{ sleep: string; at: number }>,
  };
}

const leadOn = (model: string, prompt: string) =>
  scriptOf(`const lead = session({ label: 'lead', model: '${model}', can: { start: true } })
return await lead.send('${prompt}')`);

describe("a parent that waits inside its turn", () => {
  for (const [program, model] of PROGRAMS) {
    it(`a working parent that sleeps hears once that a message waits, and its next turn delivers the message (${program})`, async () => {
      const s = timedStores();
      const board = new SteeringBoard();
      const activity: Array<{ step: ActivityStep; entry: ActivityEntry }> = [];
      const rules = [
        by("tester", { calls: [done("All 12 tests pass.")], answer: "Tested." }),
        by("lead", { match: "Test the calculator", calls: [start("tester", "Run the tests."), working], sleep: { ms: 15000 }, answer: "Working." }),
        by("lead", { match: "new messages", calls: [done("Tested.")], answer: "Tested." }),
      ];
      const { run, journal, place } = await runOnEndpoint(rules, leadOn(model, "Test the calculator."), {}, {
        queue: s.queue,
        children: s.children,
        steering: board,
        onActivity: (step, entry) => activity.push({ step, entry }),
      });
      assert.equal(run.result, "Tested.", run.logs.join("\n"));

      const { steers, notes, sleeps } = noteLines(place.dir, "Test the calculator");
      assert.deepEqual(
        sleeps.map((line) => line.sleep),
        ["input"],
        "the note woke the lead's sleep",
      );
      assert.equal(notes.size, 1, "one note");
      assert.deepEqual(
        steers.filter((line) => line.state !== "queued").map((line) => line.state),
        ["read"],
        "the lead's turn read the note",
      );

      const [first, next] = rowsOf(journal, "lead");
      const [message] = from(s.stored(), "tester", "done");
      assert.ok(message, "the tester's result went to the lead's queue");
      assert.deepEqual(first?.deliveries ?? [], [], "the turn that heard the note delivered nothing");
      assert.deepEqual(
        next?.deliveries?.map((delivery) => delivery.id),
        [message.id],
        "the next turn delivers the message, with its row",
      );
      const all = rowsOf(journal, "lead").flatMap((row) => row.deliveries ?? []);
      assert.equal(all.filter((delivery) => delivery.id === message.id).length, 1, "the message is delivered once");

      assert.ok(!s.stored().some((one) => one.text === WORDS.messageWaits), "the queue never holds the note");
      assert.ok(!all.some((delivery) => delivery.text === WORDS.messageWaits), "no row delivers the note");
      const lead = activity.filter(({ step }) => step.label === "lead").map(({ entry }) => entry);
      assert.ok(
        lead.some((entry) => entry.kind === "note" && entry.text === WORDS.messageWaits),
        `the lead's activity shows the note as a note:\n${JSON.stringify(lead, null, 1)}`,
      );
      assert.ok(!lead.some((entry) => entry.kind === "tell" && entry.text === WORDS.messageWaits), "the note is no person's tell");
    });

    it(`a second message in the same turn steers nothing more (${program})`, async () => {
      const s = timedStores();
      const board = new SteeringBoard();
      const rules = [
        by("adder", { calls: [done("Add fixed.")], answer: "Add fixed." }),
        by("subtracter", { delayMs: 1500, calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
        by("lead", {
          match: "Fix the calculator",
          calls: [start("adder", "Fix add."), start("subtracter", "Fix subtract."), working],
          sleep: { ms: 15000, after: 4000 },
          answer: "Working.",
        }),
        by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
      ];
      const { run, place } = await runOnEndpoint(rules, leadOn(model, "Fix the calculator."), {}, { queue: s.queue, children: s.children, steering: board });
      assert.equal(run.result, "Both fixed.", run.logs.join("\n"));

      const { notes, sleeps } = noteLines(place.dir, "Fix the calculator");
      assert.deepEqual(
        sleeps.map((line) => line.sleep),
        ["input"],
      );
      const ended = sleeps[0]!.at;
      for (const name of ["adder", "subtracter"]) {
        const stored = s.appended.find((one) => one.label === name);
        assert.ok(stored && stored.at < ended, `${name}'s result reached the queue while the lead's turn ran`);
      }
      assert.equal(notes.size, 1, "two messages, one note");
    });

    it(`a parent whose last report is done hears no note while it sleeps (${program})`, async () => {
      const s = timedStores();
      const board = new SteeringBoard();
      const rules = [
        by("tester", { calls: [done("All 12 tests pass.")], answer: "Tested." }),
        by("lead", { match: "Test the calculator", calls: [start("tester", "Run the tests."), done("Started the tester.")], sleep: { ms: 5000 }, answer: "Started." }),
      ];
      const { run, place } = await runOnEndpoint(rules, leadOn(model, "Test the calculator."), {}, { queue: s.queue, children: s.children, steering: board });
      assert.equal(run.result, "Started the tester.", run.logs.join("\n"));

      const { steers, sleeps } = noteLines(place.dir, "Test the calculator");
      assert.deepEqual(
        sleeps.map((line) => line.sleep),
        ["time"],
      );
      const stored = s.appended.find((one) => one.label === "tester");
      assert.ok(stored && stored.at < sleeps[0]!.at, "the tester's result reached the queue while the lead's turn ran");
      assert.deepEqual(steers, [], "no note");
    });
  }
});
