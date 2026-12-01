// Resume and replay of children (DESIGN "Children", "Resume and replay"; scenario 12 and the crash
// point "between a child's line and its launch" of ACCEPTANCE.md). A worker that starts, a resumed
// one included, runs each child whose line has no end once, and the child's turns replay its rows
// by its session, calling no program for them. A child's turn never takes the row of a script call
// with the same prompt. A parent turn that runs again finds its child by name and launches nothing
// new. A child's message to its parent is keyed by the child and its row, so a replayed row stores
// nothing twice. A late result stays late after a resume, and an answer given while the run was
// paused counts once the child relaunches. The resumed journal equals that of a run nobody cut off.
//
// The steps run on the fake programs with the run's endpoint open. The run's queue and child lines
// are files of their own, and a resumed run opens new stores on the same files, as a new worker
// does. Each run of a test has a place of its own, so the fakes' lines of a resumed run show which
// turns called a program.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { CheckpointCallContext } from "../src/checkpoint-call.js";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { WORDS } from "../src/protocol/words.js";
import { continueRows } from "../src/run-rows.js";
import { journalByTurn, onChildLine } from "../src/testing.js";
import type { JournalEntry, WorkflowAgentAttemptControl } from "../src/workflow.js";
import type { WorkflowCallRecord } from "../src/workflow-result.js";
import { by, callsOf, childStores, codeOf, done, from, linesOf, rowsOf, start, working } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { journalResume } from "./helpers/journal-resume.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-children-resume-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

/**
 * A run's queue and child lines on files of their own, a way to open them again as a new worker
 * does, and the fakes' place, which the resumed run uses too, as it finds its programs' sessions there.
 */
const stores = () => {
  const n = ++files;
  return { first: childStores(base, n), again: () => childStores(base, n), place: fakePlace() };
};

/** A lead on Haiku with this grant, and its sends. */
const lead = (can: string, ...prompts: string[]) =>
  scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: ${can} })
${prompts.slice(0, -1).map((prompt) => `await lead.send('${prompt}')\n`).join("")}return await lead.send('${prompts.at(-1)}')`);

/** The rows of a run cut off and the rows its resume added, by index, as the run's journal holds them. */
const merged = (cut: JournalEntry[], resumed: JournalEntry[]) => [...new Map([...cut, ...resumed].map((row) => [row.index, row])).values()];

/** A cancel as a host sends it, which pauses the run. */
const pause = () => new WorkflowError("agent call cancelled by host", WorkflowErrorCode.AGENT_CANCELLED, { recoverable: true });

describe("a resumed run and its children", () => {
  const SCRIPT = lead("{ start: true }", "Start the helpers.");
  /** The rules of the lead and its two helpers. subtracter waits for the file `hold` before it reports. */
  const rules = (hold: string) => [
    by("adder", { calls: [done("Added.")], answer: "Added." }),
    by("subtracter", { hold, calls: [done("Subtracted.")], answer: "Subtracted." }),
    by("lead", { match: "Start the helpers", calls: [start("adder", "Fix add."), start("subtracter", "Fix subtract."), working], answer: "Working." }),
    // The lead's first turn on its queue reads adder's result and lets subtracter go on.
    by("lead", { match: "new messages", times: 1, calls: [working], run: "touch ../lead-went-on", answer: "Working." }),
    by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
  ];
  /** On the resume: the lead's turns that replay call no program, so its next turn on its queue reports done. */
  const resumeRules = [
    by("adder", { calls: [done("Added.")], answer: "Added." }),
    by("subtracter", { calls: [done("Subtracted.")], answer: "Subtracted." }),
    by("lead", { match: "Start the helpers", calls: [start("adder", "Fix add."), start("subtracter", "Fix subtract."), working], answer: "Working." }),
    by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
    by("lead", { match: "Continue the task", calls: [done("Nobody came.")], answer: "Nobody came." }),
  ];

  /**
   * The run is cut off once the lead read adder's result, while subtracter still works: the
   * journal holds the lead's first turn, adder's turn and the lead's turn that read it. The run is
   * then resumed from those rows on stores opened again on the same files.
   */
  async function cutAndResume(runId: string) {
    const s = stores();
    const cut = new AbortController();
    const rows: JournalEntry[] = [];
    let leadRows = 0;
    const onAgentJournal = (row: JournalEntry) => {
      rows.push(row);
      if (row.call?.label === "lead" && ++leadRows === 2) cut.abort(new Error("the worker died here"));
    };
    await runOnEndpoint(rules("never-opens"), SCRIPT, { runId, signal: cut.signal, onAgentJournal }, { queue: s.first.queue, children: s.first.children }, s.place).then(
      () => assert.fail("the cut run ends"),
      () => undefined,
    );
    assert.deepEqual(
      rows.map((row) => [row.index, row.call?.label]).sort((a, b) => Number(a[0]) - Number(b[0])),
      [
        [0, "lead"],
        [1, "adder"],
        [3, "lead"],
      ],
      "the cut run journaled the lead's first turn, adder's turn and the lead's turn that read it",
    );
    const again = s.again();
    const resumed = await runOnEndpoint(resumeRules, SCRIPT, journalResume(rows, runId), { queue: again.queue, children: again.children }, s.place);
    return { cut: rows, resumed, stores: again };
  }

  it("a resumed run replays a child's rows by its session and calls no program for them", { timeout: 60_000 }, async () => {
    const { resumed } = await cutAndResume("run-children-resume-replay");
    assert.equal(resumed.run.result, "Both fixed.", resumed.run.logs.join("\n"));
    assert.deepEqual(linesOf(resumed.lines, "adder"), [], "adder's turn called no program on the resume");
    const adder = (resumed.run.calls ?? []).filter((call) => call.label === "adder");
    assert.ok(adder.length > 0, "adder ran again on the resume, as a child whose line has no end");
    assert.deepEqual(
      adder.map((call) => call.origin),
      adder.map(() => "journal-replay"),
      "each of adder's turns replayed its row",
    );
    assert.equal(linesOf(resumed.lines, "subtracter").length, 1, "subtracter, which had no row, ran its turn on the program");
  });

  it("a child's done message delivered before the crash is not delivered again", { timeout: 60_000 }, async () => {
    const { resumed, stores: s } = await cutAndResume("run-children-resume-once");
    assert.equal(resumed.run.result, "Both fixed.", resumed.run.logs.join("\n"));
    assert.equal(from(s.stored(), "adder", "done").length, 1, "adder's replayed row stored its done message nothing twice");
    const last = rowsOf(resumed.journal, "lead").at(-1);
    assert.deepEqual(
      (last?.deliveries ?? []).map((delivery) => delivery.from.kind === "child" && delivery.from.session.label),
      ["subtracter"],
      "the lead's last turn read subtracter's result, and adder's not again",
    );
  });

  it("the resumed journal equals that of a run nobody cut off", { timeout: 90_000 }, async () => {
    const runId = "run-children-resume-journal";
    const { cut, resumed } = await cutAndResume(runId);
    assert.equal(resumed.run.result, "Both fixed.", resumed.run.logs.join("\n"));
    const s = stores();
    const whole = await runOnEndpoint(rules("lead-went-on"), SCRIPT, { runId }, { queue: s.first.queue, children: s.first.children }, s.place);
    assert.equal(whole.run.result, "Both fixed.", whole.run.logs.join("\n"));
    // A call with no row of the run takes an index past the highest recorded one, so indexes differ
    // from the uncut run's, and the two journals are compared by session and turn.
    assert.deepEqual(journalByTurn(merged(cut, resumed.journal), runId), journalByTurn(whole.journal, runId));
  });

  it("a child's turn with the prompt of a script call never takes that call's row", { timeout: 60_000 }, async () => {
    const runId = "run-children-resume-prompt";
    const s = stores();
    const tests = `await agent('Run the tests.', { label: 'runner', model: '${MODEL}' })`;
    const first = await runOnEndpoint([by("runner", { answer: "Tests pass." })], scriptOf(`return ${tests}`), { runId }, { queue: s.first.queue, children: s.first.children }, s.place);
    assert.equal(first.run.result, "Tests pass.", first.run.logs.join("\n"));

    // The changed script starts a helper with the same prompt before the script's call.
    const changed = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
await lead.send('Start the tester.')
return ${tests}`);
    const again = s.again();
    const resumed = await runOnEndpoint(
      [
        by("tester", { calls: [done("Tests ran.")], answer: "Tests ran." }),
        by("runner", { answer: "Tests pass, run again." }),
        by("lead", { match: "Start the tester", calls: [start("tester", "Run the tests."), working], answer: "Working." }),
        by("lead", { match: "new messages|Continue the task", calls: [done("Tested.")], answer: "Tested." }),
      ],
      changed,
      journalResume(first.journal, runId),
      { queue: again.queue, children: again.children },
      s.place,
    );
    assert.equal(resumed.run.result, "Tests pass.", "the script's call replayed its row");
    assert.equal(linesOf(resumed.lines, "tester").length, 1, "the helper's turn ran on the program");
    assert.deepEqual(linesOf(resumed.lines, "runner"), [], "the script's call called no program");
    assert.deepEqual(rowsOf(resumed.journal, "tester")[0]?.result, { status: "done", result: "Tests ran.", message: null }, "the helper's row is its own");
  });

  describe("scenario 12: a worker killed between a child's line and its launch", () => {
    const SCRIPT12 = lead("{ start: { max: 1, model: 'haiku' } }", "Start the helpers.");
    const helperA = by("A", { calls: [done("A done.")], answer: "A done." });

    /** The first run: the lead starts A, and the worker dies once A's line is written, before A launches. */
    async function killedAfterLine(runId: string) {
      const s = stores();
      const cut = new AbortController();
      const lines: string[] = [];
      onChildLine((line) => {
        lines.push(line.name);
        onChildLine(undefined);
        cut.abort(new Error("the worker died here"));
        throw new Error("the worker died here");
      });
      const rows: JournalEntry[] = [];
      try {
        await runOnEndpoint(
          [helperA, by("lead", { match: "Start the helpers", calls: [start("A", "Do A."), working], answer: "Working." })],
          SCRIPT12,
          { runId, signal: cut.signal, onAgentJournal: (row) => void rows.push(row) },
          { queue: s.first.queue, children: s.first.children },
          s.place,
        ).then(
          () => assert.fail("the killed run ends"),
          () => undefined,
        );
      } finally {
        onChildLine(undefined);
      }
      assert.deepEqual(lines, ["A"], "the worker died after A's line");
      assert.deepEqual(rows, [], "the lead's turn was cut off, so it has no row");
      assert.deepEqual(s.first.children.open().map((line) => line.name), ["A"], "A's line has no end");
      return { rows, again: s.again(), place: s.place };
    }

    it("a parent turn that runs again finds its child by name and launches nothing new", { timeout: 60_000 }, async () => {
      const runId = "run-children-resume-12";
      const { rows, again, place } = await killedAfterLine(runId);
      const resumed = await runOnEndpoint(
        [
          helperA,
          by("lead", { match: "Start the helpers", calls: [start("A", "Do A."), start("B", "Do B."), start("C", "Do C.", "opus"), working], answer: "Working." }),
          by("lead", { match: "new messages", calls: [done("A came back.")], answer: "A came back." }),
          by("lead", { match: "Continue the task", calls: [done("No helper.")], answer: "No helper." }),
        ],
        SCRIPT12,
        journalResume(rows, runId),
        { queue: again.queue, children: again.children },
        place,
      );
      assert.equal(resumed.run.result, "A came back.", resumed.run.logs.join("\n"));
      const [turn] = rowsOf(resumed.journal, "lead");
      const [a, b, c] = callsOf(turn, "start");
      assert.deepEqual(a?.reply, { accepted: true, text: WORDS.givenBack("A"), name: "A" }, "the same name gives the same child back");
      assert.equal(codeOf(b), "limit", `B is refused: ${JSON.stringify(b?.reply)}`);
      assert.ok(b?.reply.text.includes(WORDS.grant.overMax(1)), `B's reply names the limit: ${b?.reply.text}`);
      assert.equal(codeOf(c), "limit", `C is refused: ${JSON.stringify(c?.reply)}`);
      assert.ok(c?.reply.text.includes(WORDS.grant.notModel("opus", "haiku")), `C's reply names the model: ${c?.reply.text}`);
      assert.deepEqual(
        [again.children.byName("A")?.name, again.children.byName("B"), again.children.byName("C")],
        ["A", undefined, undefined],
        "the run has one child",
      );
      assert.equal(linesOf(resumed.lines, "A").length, 1, "A ran once");
      assert.equal(from(again.stored(), "A", "done").length, 1);
    });

    it("a line written and never launched launches after the resume", { timeout: 60_000 }, async () => {
      const runId = "run-children-resume-line";
      const { rows, again, place } = await killedAfterLine(runId);
      // The lead's turn that runs again starts nothing: A launches from its line.
      const resumed = await runOnEndpoint(
        [
          helperA,
          by("lead", { match: "Start the helpers", calls: [working], answer: "Working." }),
          by("lead", { match: "new messages", calls: [done("A came back.")], answer: "A came back." }),
          by("lead", { match: "Continue the task", calls: [done("No helper.")], answer: "No helper." }),
        ],
        SCRIPT12,
        journalResume(rows, runId),
        { queue: again.queue, children: again.children },
        place,
      );
      assert.equal(resumed.run.result, "A came back.", resumed.run.logs.join("\n"));
      assert.equal(linesOf(resumed.lines, "A").length, 1, "A ran once");
      assert.equal(from(again.stored(), "A", "done").length, 1, "A's result reached the lead's queue");
      assert.deepEqual(again.children.open(), [], "A ended with the lead's step");
    });
  });

  it("an answer given while the run was paused counts after the resume, once the child relaunches", { timeout: 60_000 }, async () => {
    const runId = "run-children-resume-ask";
    const s = stores();
    const script = lead("{ start: true }", "Start asker.");
    const attempts: WorkflowAgentAttemptControl[] = [];
    const asked: CheckpointCallContext[] = [];
    // The person is asked, and the host pauses the run before an answer comes.
    const confirm = (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
      asked.push(context!);
      setTimeout(() => attempts.find((attempt) => attempt.label === "lead")?.controller.abort(pause()), 300);
      return new Promise<unknown>(() => {});
    };
    const rows: JournalEntry[] = [];
    const calls: WorkflowCallRecord[] = [];
    const outcome = await runOnEndpoint(
      [
        by("asker", { status: [{ status: "question", message: "Which file?" }, { status: "done", result: "Used calc.js." }] }),
        by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: "for i in $(seq 1 300); do [ -f never-there ] && break; sleep 0.1; done", answer: "Working." }),
      ],
      script,
      {
        runId,
        confirm,
        onAgentAttempt: (attempt) => void attempts.push(attempt),
        onAgentJournal: (row) => void rows.push(row),
        onCallRecord: (record) => void calls.push(record),
      },
      { queue: s.first.queue, children: s.first.children },
      s.place,
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    assert.ok(outcome instanceof WorkflowError && outcome.code === WorkflowErrorCode.PAUSE_REQUESTED, `the run pauses: ${String(outcome)}`);
    assert.equal(asked.length, 1, "asker asked the person");
    const question = asked[0]!;

    // The answer the person gave while the run was paused: it counts for the question of the same
    // run, call index and hash, as the run's inbox keys it. A question is answered in the session
    // (answeredBy "join"), so the child's next turn is "Continue the task.". The lead's turn waits
    // until the answer is read. A question of another key gets no answer, so the run never ends.
    const again = s.again();
    const reasked: CheckpointCallContext[] = [];
    const answer = async (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
      reasked.push(context!);
      s.place.gate("answered");
      return context?.scope === question.scope && context.callIndex === question.callIndex && context.hash === question.hash ? "Use calc.js." : new Promise<string>(() => {});
    };
    const resumed = await runOnEndpoint(
      [
        by("asker", { match: "Continue the task", calls: [done("Used calc.js.")], answer: "Used calc.js." }),
        by("asker", { status: [{ status: "question", message: "Which file?" }] }),
        by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: "for i in $(seq 1 150); do [ -f ../answered ] && break; sleep 0.1; done", answer: "Working." }),
        by("lead", { match: "new messages|Continue the task", calls: [done("Fixed.")], answer: "Fixed." }),
      ],
      script,
      // The resume reads the run's journal and call rows, as a worker reads them from the run's
      // state, so the paused turns keep their indexes.
      { runId, resume: { rows: continueRows(runId, { journal: rows, calls }).resume }, confirm: answer },
      { queue: again.queue, children: again.children },
      s.place,
    );
    assert.equal(resumed.run.result, "Fixed.", resumed.run.logs.join("\n"));
    assert.deepEqual(
      reasked.map((context) => [context.scope, context.callIndex, context.hash]),
      [[question.scope, question.callIndex, question.hash]],
      "the relaunched child asked the same question once, which the answer given meanwhile fits",
    );
    assert.equal(from(again.stored(), "asker", "done").length, 1, "the child went on with the answer and reported done");
    assert.deepEqual(
      linesOf(resumed.lines, "asker").map((line) => line.prompt),
      ["Continue the task."],
      "the relaunched child's question turn replays from its row, and its next turn goes on after the answer",
    );
  });

  it("a child's result that came late stays late after a resume", { timeout: 60_000 }, async () => {
    const runId = "run-children-resume-late";
    const s = stores();
    const script = lead("{ start: true }", "Start slow.", "Go on.");
    const slow = by("slow", { delayMs: 1500, calls: [done("Slow result.")], answer: "Slow result." });
    const startSlow = by("lead", { match: "Start slow", calls: [start("slow", "Take your time."), done("Started.")], answer: "Started." });
    const cut = new AbortController();
    const rows: JournalEntry[] = [];
    await runOnEndpoint(
      [slow, startSlow, by("lead", { match: "Go on", hold: "never-opens", calls: [done("Went on.")], answer: "Went on." })],
      script,
      {
        runId,
        signal: cut.signal,
        onAgentJournal: (row) => void rows.push(row),
        onAgentStart: (event) => void (event.prompt.includes("Go on") && cut.abort(new Error("the worker died here"))),
      },
      { queue: s.first.queue, children: s.first.children },
      s.place,
    ).then(
      () => assert.fail("the cut run ends"),
      () => undefined,
    );
    const [late] = from(s.first.stored(), "slow", "done");
    assert.ok(late, "slow's result reached the queue after the lead's step ended");

    const again = s.again();
    const resumed = await runOnEndpoint(
      [slow, startSlow, by("lead", { match: "Go on", calls: [done("Went on.")], answer: "Went on." })],
      script,
      journalResume(rows, runId),
      { queue: again.queue, children: again.children },
      s.place,
    );
    assert.equal(resumed.run.result, "Went on.", resumed.run.logs.join("\n"));
    assert.deepEqual(linesOf(resumed.lines, "slow"), [], "slow, which ended with the lead's step, did not run again");
    const goOn = rowsOf(resumed.journal, "lead").at(-1);
    assert.deepEqual(goOn?.deliveries ?? [], [], "the late result reached nobody after the resume");
  });
});
