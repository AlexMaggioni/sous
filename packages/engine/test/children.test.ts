// `start` and a child's life in one worker (DESIGN "The tools", "Children", "How a step ends",
// "The queue", "The dry run"; scenarios 11 and 13 of ACCEPTANCE.md, capstone 3). A start the grant
// allows launches the child at once, as a session of the run with its name as its label, its
// parent's program, folder and effort, and the parent on each of its rows. Its done report, its
// failure or its question goes to its parent's queue. A parent that reports working waits on its
// queue while a child runs, and gives up its slot meanwhile. A step does not end while its children
// run, and a child ends when its parent's step ends. A say to a done child gives it a new turn, and
// a say to an ended one is refused with session_ended. A child's name is unique in the run.
//
// The steps run on the fake programs with the run's endpoint open, with the run's queue and child
// lines on files of their own. A rule keyed by a child's label answers that child's turns.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { childMessage, childRef } from "../src/protocol/children.js";
import { reachLine, WORDS } from "../src/protocol/words.js";
import { SlotPool } from "../src/runs/slots.js";
import { PERSON, testHome } from "../src/testing.js";
import { dryRun } from "../src/workflows/dry-run.js";
import type { JournalEntry } from "../src/workflow.js";
import { by, callsOf, childStores, codeOf, done, from, linesOf, rowsOf, say, start, working } from "./helpers/children.js";
import { fakePlace, type FakeLine } from "./helpers/fake-steps.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-children-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

/** The run's queue and child lines on files of their own, what the queue stored, and the ends the child file holds. */
const stores = () => childStores(base, ++files);

/** A lead on Haiku that may start helpers, and its one send. */
const lead = (prompt: string, extra = "") =>
  scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
${extra}return await lead.send('${prompt}')`);

describe("start and a child's life", () => {
  it("start launches each child at once and answers with its name; both children's rows have parent lead and the lead's turn, and differ by session", async () => {
    const s = stores();
    // The lead's turn waits, after its calls, for a file fix-add makes, so it sees fix-add run while
    // its own turn still runs.
    const waitForAdd = "for i in $(seq 1 150); do [ -f fix-add-ran ] && touch lead-saw && break; sleep 0.1; done";
    const rules = [
      by("fix-add", { calls: [done("Add fixed.")], run: "touch fix-add-ran", answer: "Add fixed." }),
      by("fix-subtract", { calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
      by("lead", { match: "Fix the calculator", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], run: waitForAdd, answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
    ];
    const { run, journal, place } = await runOnEndpoint(rules, lead("Fix the calculator."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Both fixed.", run.logs.join("\n"));

    const [first] = rowsOf(journal, "lead");
    const starts = callsOf(first, "start");
    assert.deepEqual(
      starts.map((call) => call.reply),
      ["fix-add", "fix-subtract"].map((name) => ({ accepted: true, text: WORDS.started(name), name })),
    );
    assert.ok(existsSync(join(place.cwd, "lead-saw")), "fix-add ran while the lead's turn that started it still ran");
    const parent = starts[0]!.session;
    assert.equal(parent.label, "lead");
    for (const name of ["fix-add", "fix-subtract"]) {
      const rows = rowsOf(journal, name);
      assert.ok(rows.length > 0, `${name} has a row`);
      for (const row of rows) {
        assert.deepEqual(row.parent, { session: parent, turn: first!.index }, `${name}'s row names its parent and the turn that started it`);
        assert.equal(row.session?.key, childRef(parent.scope, name).key);
      }
      assert.deepEqual(s.children.byName(name), { name, parent, turn: first!.index, prompt: name === "fix-add" ? "Fix add in calc.js." : "Fix subtract in calc.js.", model: MODEL });
      assert.equal(from(s.stored(), name, "done").length, 1, `${name}'s done report went to the lead's queue`);
    }
    assert.equal(new Set(journal.map((row) => row.session?.key)).size, 3, "three sessions: the lead and its two children");
    assert.deepEqual(s.children.open(), [], "both children ended with their parent's step");
  });

  it("a child's done result reaches the parent's next turn, and that row lists it as delivered", async () => {
    const s = stores();
    const rules = [
      by("tester", { calls: [done("All 12 tests pass.")], answer: "Tested." }),
      by("lead", { match: "Test the calculator", calls: [start("tester", "Run the tests."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Tested.")], answer: "Tested." }),
    ];
    const { run, journal, lines } = await runOnEndpoint(rules, lead("Test the calculator."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Tested.", run.logs.join("\n"));

    const [, next] = rowsOf(journal, "lead");
    const tester = rowsOf(journal, "tester").at(-1)!;
    const sent = childMessage(s.children.byName("tester")!, { event: "done", result: "All 12 tests pass." }, tester.index);
    assert.deepEqual(next?.deliveries, [{ id: sent.id, from: sent.from, text: WORDS.child.doneWith, result: "All 12 tests pass.", order: 0 }]);
    const turn = linesOf(lines, "lead")[1];
    assert.ok(turn?.prompt.startsWith(WORDS.newMessages) || turn?.prompt.includes(WORDS.newMessages), `the lead's next turn is the new messages turn:\n${turn?.prompt}`);
    assert.ok(turn?.prompt.includes(`From tester:\n${WORDS.child.doneWith}\n"All 12 tests pass."`), `the note block holds the result:\n${turn?.prompt}`);
  });

  it("a child's failure reason reaches the parent's queue, and the child ends as failed", async () => {
    const s = stores();
    const rules = [
      by("broken", { calls: [], answer: "I looked at calc.js.", hooks: false }),
      by("lead", { match: "Fix the calculator", calls: [start("broken", "Fix it."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Gave up.")], answer: "Gave up." }),
    ];
    const { run } = await runOnEndpoint(rules, lead("Fix the calculator."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Gave up.", run.logs.join("\n"));

    const [failed] = from(s.stored(), "broken", "failed");
    assert.ok(failed?.text.startsWith(WORDS.child.failed("")), `the message says the child failed, and why: ${failed?.text}`);
    assert.ok(failed!.text.length > WORDS.child.failed("").length, "the message gives a reason");
    assert.deepEqual(s.ends(), [{ kind: "end", name: "broken", how: "failed" }]);
  });

  it("a child that asks the person waits for the answer, and the parent's queue gets the asked line", async () => {
    const s = stores();
    const rules = [
      by("asker", { status: [{ status: "question", message: "Which file?" }, { status: "done", result: "Used calc.js." }] }),
      by("lead", { match: "Fix the calculator", calls: [start("asker", "Fix the file."), working], answer: "Working." }),
      by("lead", { match: "new messages|Continue the task", calls: [done("Fixed.")], answer: "Fixed." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, lead("Fix the calculator."), { confirm: async () => "Use calc.js." }, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Fixed.", run.logs.join("\n"));

    const [asked] = from(s.stored(), "asker", "asked");
    assert.equal(asked?.text, WORDS.child.asked);
    assert.equal(from(s.stored(), "asker", "done").length, 1, "the child went on once the person answered, and reported done");
    const [, next] = rowsOf(journal, "lead");
    assert.ok(
      (next?.deliveries ?? []).some((delivery) => delivery.id === asked!.id),
      `the lead's next turn read the asked line: ${JSON.stringify(next?.deliveries)}`,
    );
  });

  it("the parent's working report waits for its queue while a child runs, and continues at once with no child running", async () => {
    const s = stores();
    const rules = [
      by("slowpoke", { delayMs: 800, calls: [done("Slow but done.")], answer: "Done." }),
      by("lead", { match: "Wait for the helper", calls: [start("slowpoke", "Take your time."), working], answer: "Working." }),
      by("lead", { match: "Work alone", calls: [working], answer: "Working." }),
      by("lead", { match: "new messages|Continue the task", calls: [done("Finished.")], answer: "Finished." }),
    ];
    const waited = await runOnEndpoint(rules, lead("Wait for the helper."), {}, { queue: s.queue, children: s.children });
    assert.equal(waited.run.result, "Finished.", waited.run.logs.join("\n"));
    const second = waited.lines.indexOf(linesOf(waited.lines, "lead")[1]!);
    const child = waited.lines.findIndex((line) => linesOf([line], "slowpoke").length === 1);
    assert.ok(waited.lines[second]?.prompt.includes(WORDS.newMessages), `the lead's next turn came for its queue:\n${waited.lines[second]?.prompt}`);
    assert.ok(child >= 0 && child < second, "the lead's next turn came after the child's turn");
    assert.ok(!linesOf(waited.lines, "lead").some((line) => line.prompt.startsWith("Continue the task")), "the lead never went on before its queue held something");

    const alone = await runOnEndpoint(rules, lead("Work alone."), {}, { queue: stores().queue });
    assert.equal(alone.run.result, "Finished.", alone.run.logs.join("\n"));
    assert.equal(linesOf(alone.lines, "lead")[1]?.prompt, "Continue the task.", "with no child running the lead goes on at once");
  });

  it("after the parent's done the step waits for its children, and a late result is recorded and delivered to nobody", async () => {
    const s = stores();
    const rules = [
      by("slow", { delayMs: 1500, calls: [done("Slow done.")], answer: "Slow done." }),
      by("lead", { match: "Start the slow helper", calls: [start("slow", "Work slowly."), done("Lead done.")], answer: "Lead done." }),
      by("after", { calls: [done("After.")], answer: "After." }),
    ];
    const script = lead("Start the slow helper.").replace("return await lead.send('Start the slow helper.')", "const first = await lead.send('Start the slow helper.')\nconst second = await agent('After.', { label: 'after', model: '" + MODEL + "' })\nreturn [first, second]");
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.deepEqual([...(run.result as unknown[])], ["Lead done.", "After."], run.logs.join("\n"));

    const slow = journal.findIndex((row) => row.call?.label === "slow");
    const next = journal.findIndex((row) => row.call?.label === "after");
    assert.ok(slow >= 0 && slow < next, "the lead's step ended only after its child's row, before the script's next step");
    const [late] = from(s.stored(), "slow", "done");
    assert.ok(late, "the late result is stored");
    const parent = callsOf(rowsOf(journal, "lead")[0], "start")[0]!.session;
    assert.deepEqual(s.queue.undelivered(parent).map((message) => message.id), [late.id], "it waits for the lead, which has no turn left");
    assert.ok(!journal.some((row) => (row.deliveries ?? []).some((delivery) => delivery.id === late.id)), "no row delivers it");
  });

  it("a say from the parent to a child that reported done gives the child a new turn with the message", async () => {
    const s = stores();
    const rules = [
      by("tester", { match: "Write tests for add", calls: [done("Wrote 3 tests.")], answer: "Wrote." }),
      by("tester", { match: "new messages", calls: [done("Added the zero test.")], answer: "Added." }),
      by("lead", { match: "Write the tests", calls: [start("tester", "Write tests for add."), working], answer: "Working." }),
      by("lead", { match: "new messages", times: 1, calls: [say(["tester"], "Add a test for zero."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Tests written.")], answer: "Tests written." }),
    ];
    const { run, journal, lines } = await runOnEndpoint(rules, lead("Write the tests."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Tests written.", run.logs.join("\n"));

    const [said] = callsOf(rowsOf(journal, "lead")[1], "say");
    assert.deepEqual(said?.reply, { accepted: true, text: WORDS.said(["tester"]) });
    assert.equal(rowsOf(journal, "tester").length, 2, "the done child got one more turn");
    const turn = linesOf(lines, "tester")[1];
    assert.ok(turn?.prompt.includes(WORDS.newMessages), `the child's new turn is the new messages turn:\n${turn?.prompt}`);
    assert.ok(!turn?.prompt.includes(WORDS.continuation), `the child's new turn is no continuation:\n${turn?.prompt}`);
    assert.ok(turn?.prompt.includes("From lead:\nAdd a test for zero."), `its note block holds the say:\n${turn?.prompt}`);
    assert.equal(from(s.stored(), "tester", "done").length, 2, "each of its done reports reached the lead's queue");
  });

  it("a say that reached a child while its turn ran gives it a new messages turn after its done report", async () => {
    const s = stores();
    const place = fakePlace();
    const rules = [
      // The tester's first turn waits until the lead's say is in its queue, then reports done.
      by("tester", { match: "Write tests for add", hold: "said", calls: [done("Wrote 3 tests.")], answer: "Wrote." }),
      by("tester", { match: "new messages", calls: [done("Added the zero test.")], answer: "Added." }),
      by("lead", { match: "Write the tests", calls: [start("tester", "Write tests for add."), say(["tester"], "Add a test for zero."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Tests written.")], answer: "Tests written." }),
    ];
    // The queue stores the say once the lead's row settles, in the same tick as the row's journal
    // entry, so the tester's held turn goes on only once its message waits.
    const gate = (row: JournalEntry) => void (row.call?.label === "lead" && place.gate("said"));
    const { run, journal, lines } = await runOnEndpoint(rules, lead("Write the tests."), { onAgentJournal: gate }, { queue: s.queue, children: s.children }, place);
    assert.equal(run.result, "Tests written.", run.logs.join("\n"));

    const [said] = callsOf(rowsOf(journal, "lead")[0], "say");
    assert.deepEqual(said?.reply, { accepted: true, text: WORDS.said(["tester"]) });
    const stored = s.stored();
    const saidAt = stored.findIndex((message) => message.from.kind === "agent" && message.text === "Add a test for zero.");
    const doneAt = stored.findIndex((message) => message.from.kind === "child" && message.from.session.label === "tester" && message.from.event === "done");
    assert.ok(saidAt >= 0 && saidAt < doneAt, `the queue stored the say before the tester's first done report:\n${JSON.stringify(stored, null, 2)}`);
    assert.equal(rowsOf(journal, "tester").length, 2, "the tester got one more turn for the message its done turn never read");
    const turn = linesOf(lines, "tester")[1];
    assert.ok(turn?.prompt.includes(WORDS.newMessages), `the tester's new turn is the new messages turn:\n${turn?.prompt}`);
    assert.ok(!turn?.prompt.includes(WORDS.continuation), `the tester's new turn is no continuation:\n${turn?.prompt}`);
    assert.ok(turn?.prompt.includes("From lead:\nAdd a test for zero."), `its note block holds the say:\n${turn?.prompt}`);
  });

  it("a say to a child that has ended is refused with session_ended", async () => {
    const s = stores();
    const rules = [
      by("broken", { calls: [], answer: "I looked at calc.js.", hooks: false }),
      by("lead", { match: "Fix the calculator", calls: [start("broken", "Fix it."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [say(["broken"], "Try again."), done("Gave up.")], answer: "Gave up." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, lead("Fix the calculator."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Gave up.", run.logs.join("\n"));

    const next = rowsOf(journal, "lead")[1];
    const [said] = callsOf(next, "say");
    assert.equal(codeOf(said), "session_ended");
    // The lead reaches no session now: its one child ended.
    assert.equal(said?.reply.text, `${WORDS.refusals.session_ended} ${reachLine([])}`);
    assert.equal(said?.message, undefined, "a refused say sends no message");
    assert.equal(next?.recoveries?.refusedCalls, 1);
  });

  it("a child's say to a sibling is refused with outside_grant and counted, and its say to its parent is allowed", async () => {
    const s = stores();
    const rules = [
      by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }),
      by("fix-subtract", { calls: [say(["fix-add"], "I touched add too."), say(["lead"], "Subtract needs add."), done("Subtract fixed.")], answer: "Subtract fixed." }),
      by("lead", { match: "Fix the calculator", calls: [start("fix-add", "Fix add."), start("fix-subtract", "Fix subtract."), working], answer: "Working." }),
      by("lead", { match: "new messages|Continue the task", calls: [done("Fixed.")], answer: "Fixed." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, lead("Fix the calculator."), {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Fixed.", run.logs.join("\n"));

    const row = rowsOf(journal, "fix-subtract")[0];
    const [sibling, parent] = callsOf(row, "say");
    assert.equal(codeOf(sibling), "outside_grant");
    assert.ok(sibling?.reply.text.endsWith(reachLine(["lead"])), `the reply ends with the child's reach, its parent: ${sibling?.reply.text}`);
    assert.deepEqual(parent?.reply, { accepted: true, text: WORDS.said(["lead"]) });
    assert.equal(row?.recoveries?.refusedCalls, 1);
  });

  for (const [program, model] of PROGRAMS) {
    it(`a child runs on the parent's program, folder and effort, and its model (${program})`, async () => {
      const s = stores();
      const dir = mkdtempSync(join(base, "folder-"));
      const script = scriptOf(`const lead = session({ label: 'lead', model: '${model}', effort: 'low', cwd: ${JSON.stringify(dir)}, can: { start: true } })
return await lead.send('Send the probe.')`);
      const rules = [
        by("probe", { calls: [done("Probed.")], answer: "Probed." }),
        by("lead", { match: "Send the probe", calls: [start("probe", "Look around."), done("Sent.")], answer: "Sent." }),
      ];
      const { run, lines } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
      assert.equal(run.result, "Sent.", run.logs.join("\n"));

      type Line = FakeLine & { cwd?: string; model?: string | null; effort?: string | null };
      const [parent] = linesOf(lines, "lead") as Line[];
      const [probe] = linesOf(lines, "probe") as Line[];
      assert.ok(probe, "the child ran");
      assert.equal(probe.program, program);
      assert.equal(probe.model, parent?.model, "the child runs the parent's model");
      assert.equal(probe.effort, "low");
      assert.equal(realpathSync(probe.cwd!), realpathSync(dir), "the child works in the parent's folder");
      assert.equal(s.children.byName("probe")?.model, model);
    });
  }

  it("a start with a name a script session or a nested workflow's step has is refused with name_taken, and a later session cannot take a child's name", async () => {
    const s = stores();
    const inner = `export const meta = { name: 'inner', description: 'a nested workflow' }\nreturn await agent('Check inner.', { label: 'inner-check', model: '${MODEL}' })`;
    const script = scriptOf(`const reviewer = session({ label: 'reviewer', model: '${MODEL}' })
await workflow(${JSON.stringify(inner)})
const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
const out = await lead.send('Start the helpers.')
let caught = null
try { session({ label: 'helper' }) } catch (error) { caught = String(error.message) }
return { out, caught, reviewer: reviewer.label }`);
    const rules = [
      by("inner-check", { calls: [done("Checked.")], answer: "Checked." }),
      by("helper", { calls: [done("Helped.")], answer: "Helped." }),
      by("lead", { match: "Start the helpers", calls: [start("reviewer", "Review."), start("inner-check", "Check."), start("helper", "Help."), done("Started.")], answer: "Started." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    const result = run.result as { out: string; caught: string | null };
    assert.equal(result.out, "Started.", run.logs.join("\n"));

    const starts = callsOf(rowsOf(journal, "lead")[0], "start");
    assert.deepEqual(
      starts.map((call) => codeOf(call) ?? "accepted"),
      ["name_taken", "name_taken", "accepted"],
    );
    assert.match(result.caught ?? "", /the label "helper" is in use by a helper agent of this run/);
  });

  it("a session with no can that calls start is refused, the step does not fail, and no child line exists", async () => {
    const s = stores();
    const script = scriptOf(`const impl = session({ label: 'impl', model: '${MODEL}' })
return await impl.send('Fix add.')`);
    const rules = [by("impl", { match: "Fix add", calls: [start("helper", "Run the tests."), done("Fixed.")], answer: "Fixed." })];
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Fixed.", run.logs.join("\n"));
    assert.equal(codeOf(callsOf(rowsOf(journal, "impl")[0], "start")[0]), "outside_grant");
    assert.equal(existsSync(s.file), false, "no child line was written");
    assert.deepEqual(rowsOf(journal, "helper"), [], "no child ran");
  });

  it("children stop when their parent's step fails on maxTurns, and end as parent_ended", async () => {
    const s = stores();
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
try { return await lead.send('Start the stuck helper.', { maxTurns: 1 }) } catch (error) { return 'caught: ' + error.message }`);
    const rules = [
      by("stuck", { hold: "never-opens", calls: [done("Never.")], answer: "Never." }),
      by("lead", { match: "Start the stuck helper", calls: [start("stuck", "Wait forever."), working], answer: "Working." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.match(String(run.result), /^caught: /, run.logs.join("\n"));
    assert.deepEqual(callsOf(rowsOf(journal, "lead")[0], "start").map((call) => call.reply.accepted), [true]);
    assert.deepEqual(rowsOf(journal, "stuck"), [], "the cancelled child kept no row");
    assert.deepEqual(s.ends(), [{ kind: "end", name: "stuck", how: "parent_ended" }]);
  });

  it("with until turn the step ends after its one turn, once its children finish", async () => {
    const s = stores();
    const rules = [
      by("quick", { delayMs: 800, calls: [done("Quick done.")], answer: "Quick done." }),
      by("lead", { match: "Start one", calls: [start("quick", "Be quick."), done("Started one.")], answer: "Started one." }),
      by("after", { calls: [done("After.")], answer: "After." }),
    ];
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
const first = await lead.send('Start one.', { until: 'turn' })
const second = await agent('After.', { label: 'after', model: '${MODEL}' })
return [first, second]`);
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.deepEqual([...(run.result as unknown[])], ["Started one.", "After."], run.logs.join("\n"));
    const quick = journal.findIndex((row) => row.call?.label === "quick");
    assert.ok(quick >= 0 && quick < journal.findIndex((row) => row.call?.label === "after"), "the one-turn step ended after its child's row");
    assert.equal(rowsOf(journal, "lead").length, 1, "the step sent one turn");
  });

  it("a parent that waits on its queue gives up its slot, so with one slot its child runs between the parent's turns", async () => {
    const s = stores();
    const slots = new SlotPool(join(base, `slots-${files}`), join(base, `tickets-${files}`), () => 1, "user", 50);
    const rules = [
      by("solo", { calls: [done("Solo done.")], answer: "Solo done." }),
      by("lead", { match: "Share the slot", calls: [start("solo", "Run alone."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [done("Shared.")], answer: "Shared." }),
    ];
    const { run, lines } = await runOnEndpoint(rules, lead("Share the slot."), {}, { queue: s.queue, children: s.children, slots });
    assert.equal(run.result, "Shared.", run.logs.join("\n"));
    const order = lines.map((line) => (linesOf([line], "solo").length ? "solo" : linesOf([line], "lead").length ? "lead" : "other"));
    assert.deepEqual(order, ["lead", "solo", "lead"]);
  });

  it("a child with no model runs on its parent's model, the run's config default included", async () => {
    const s = stores();
    const script = scriptOf(`const lead = session({ label: 'lead', can: { start: true } })
return await lead.send('Get help.')`);
    const rules = [
      by("aide", { calls: [done("Aided.")], answer: "Aided." }),
      by("lead", { match: "Get help", calls: [start("aide", "Help out."), done("Helped.")], answer: "Helped." }),
    ];
    const { run, lines } = await runOnEndpoint(rules, script, { defaultModel: MODEL }, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Helped.", run.logs.join("\n"));
    assert.equal(s.children.byName("aide")?.model, MODEL);
    assert.equal((linesOf(lines, "aide")[0] as (FakeLine & { model?: string }) | undefined)?.model, "haiku");
  });

  it("sous check --dry-run on a script with can.start starts no child", async () => {
    const { paths, projectDir } = testHome({
      kids: `export const meta = { name: 'kids', description: 'a lead that may start helpers' }
const lead = session({ label: 'lead', can: { start: true } })
return await lead.send('Fix the calculator.')`,
    });
    const dry = await dryRun(paths, { who: PERSON, workflow: "kids", projectDir, inputs: {} });
    assert.equal(dry.status, "completed", dry.reason);
    assert.deepEqual(dry.agents, ["lead"], "only the script's own step ran");
    assert.ok(dry.reports.every((report) => report.label === "lead"), "no child reported");
  });
});
