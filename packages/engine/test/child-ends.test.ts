// How a child ends with its parent's step, and what reaches the parent (DESIGN "Children"). A
// child's children end with it. A child that asks the person when its parent's step ends has its
// question withdrawn. Each of a child's messages reaches the parent's queue, its failure after an
// earlier done report too, and a result that comes after the parent's done reaches nobody, the
// parent's next step included. An unlabeled agent() step's name is taken in the run, so no child
// gets it. A cancel of the parent's step stops its children.
//
// The steps run on the fake programs with the run's endpoint open, with the run's queue and child
// lines on files of their own. A rule keyed by a child's label answers that child's turns.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { CheckpointCallContext } from "../src/checkpoint-call.js";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import type { WorkflowAgentAttemptControl } from "../src/workflow.js";
import { by, callsOf, childStores, codeOf, done, from, rowsOf, say, start, working } from "./helpers/children.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-child-ends-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;
const stores = () => childStores(base, ++files);

/** A lead that may start helpers, with these grants, whose one send has one turn. A failed send
 *  gives "caught: " and its message. */
const oneTurn = (prompt: string, can = "{ start: true }") =>
  scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: ${can} })
try { return await lead.send('${prompt}', { maxTurns: 1 }) } catch (error) { return 'caught: ' + error.message }`);

/** A shell loop that waits up to 15 seconds for the file `name` in the turn's folder. */
const waitFor = (name: string) => `for i in $(seq 1 150); do [ -f ${name} ] && break; sleep 0.1; done`;

describe("how a child ends with its parent", () => {
  it("a parent's step that ends while its child waits on its own child ends both, and the step returns", { timeout: 45_000 }, async () => {
    const s = stores();
    const rules = [
      by("leaf", { hold: "never-opens", calls: [done("Never.")], answer: "Never." }),
      by("mid", { calls: [start("leaf", "Wait forever."), working], run: "touch mid-ran", answer: "Working." }),
      by("lead", { match: "Start mid", calls: [start("mid", "Start a leaf."), working], run: `${waitFor("mid-ran")}; sleep 1`, answer: "Working." }),
    ];
    const { run, journal } = await runOnEndpoint(rules, oneTurn("Start mid.", "{ start: { children: true } }"), {}, { queue: s.queue, children: s.children });
    assert.match(String(run.result), /^caught: /, run.logs.join("\n"));
    assert.equal(codeOf(callsOf(rowsOf(journal, "mid")[0], "start")[0]), undefined, "mid started its leaf");
    assert.deepEqual(rowsOf(journal, "leaf"), [], "the leaf kept no row");
    assert.deepEqual(
      [...s.ends()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      [{ kind: "end", name: "leaf", how: "parent_ended" }, { kind: "end", name: "mid", how: "parent_ended" }],
      "the leaf ended with mid, as mid ended with the lead's step",
    );
  });

  it("a child that asks the person when its parent's step ends has its question withdrawn, and records no answer", { timeout: 45_000 }, async () => {
    const s = stores();
    const rules = [
      by("asker", { status: [{ status: "question", message: "Which file?" }, { status: "done", result: "Used calc.js." }], run: "touch asked" }),
      by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: `${waitFor("asked")}; sleep 1`, answer: "Working." }),
    ];
    const contexts: CheckpointCallContext[] = [];
    // The person never answers. A question the run withdraws stops the wait, as the worker's ask does.
    const confirm = (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
      contexts.push(context!);
      const withdrawn = context?.purpose?.withdrawn;
      return new Promise<unknown>((_, reject) => withdrawn?.addEventListener("abort", () => reject(new Error("stopped waiting")), { once: true }));
    };
    const { run, journal } = await runOnEndpoint(rules, oneTurn("Start asker."), { confirm }, { queue: s.queue, children: s.children });
    assert.match(String(run.result), /^caught: /, run.logs.join("\n"));
    assert.equal(contexts.length, 1, "the child asked the person once");
    assert.equal(contexts[0]!.purpose?.step, "asker");
    assert.equal(contexts[0]!.purpose?.withdrawn?.aborted, true, "the child's question is withdrawn when its parent's step ends");
    assert.equal(from(s.stored(), "asker", "asked").length, 1, "the parent's queue got the asked line");
    assert.equal(from(s.stored(), "asker", "done").length, 0, "the child never went on");
    assert.deepEqual(s.ends(), [{ kind: "end", name: "asker", how: "parent_ended" }]);
    assert.equal(journal.filter((row) => row.kind === "checkpoint").length, 0, "no answer was recorded");
  });

  it("a woken child that fails before it has a new row still sends its failure to the parent's queue", { timeout: 45_000 }, async () => {
    const s = stores();
    // The run's cap of 3 calls: the lead's turn, the tester's turn, the lead's next turn. The say
    // wakes the tester, whose new turn is refused at the cap before it has a row.
    const rules = [
      by("tester", { calls: [done("Wrote 3 tests.")], answer: "Wrote." }),
      by("lead", { match: "Write the tests", calls: [start("tester", "Write tests for add."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [say(["tester"], "Add a test for zero."), working], answer: "Working." }),
    ];
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
try { return await lead.send('Write the tests.') } catch (error) { return 'caught: ' + error.message }`);
    const { run, journal } = await runOnEndpoint(rules, script, { maxAgents: 3 }, { queue: s.queue, children: s.children });
    assert.match(String(run.result), /^caught: /, run.logs.join("\n"));
    assert.equal(rowsOf(journal, "tester").length, 1, "the tester's new turn has no row");
    assert.equal(from(s.stored(), "tester", "done").length, 1);
    const [failed] = from(s.stored(), "tester", "failed");
    assert.ok(failed, `the tester's failure reached the lead's queue: ${JSON.stringify(s.stored().map((message) => message.id))}`);
    assert.notEqual(failed.id, from(s.stored(), "tester", "done")[0]!.id, "the failure has an id of its own");
    assert.deepEqual(s.ends(), [{ kind: "end", name: "tester", how: "failed" }]);
  });

  it("a result that comes after the parent's done reaches nobody, the parent's next step on the same handle included", { timeout: 45_000 }, async () => {
    const s = stores();
    const rules = [
      by("slow", { delayMs: 1500, calls: [done("Slow done.")], answer: "Slow done." }),
      by("lead", { match: "Start the slow helper", calls: [start("slow", "Work slowly."), done("Lead done.")], answer: "Lead done." }),
      by("lead", { match: "Go on", calls: [done("Went on.")], answer: "Went on." }),
    ];
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
const first = await lead.send('Start the slow helper.')
const second = await lead.send('Go on.')
return [first, second]`);
    const { run, journal, lines } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.deepEqual([...(run.result as unknown[])], ["Lead done.", "Went on."], run.logs.join("\n"));

    const [late] = from(s.stored(), "slow", "done");
    assert.ok(late, "the late result is recorded");
    const [, next] = rowsOf(journal, "lead");
    assert.ok(next, "the lead's second send ran");
    assert.deepEqual(next.deliveries ?? [], [], "the second send's turn delivers nothing");
    const turn = lines.filter((line) => line.prompt.includes("Go on."))[0];
    assert.ok(turn && !turn.prompt.includes("Slow done."), `the second send's prompt holds no late result:\n${turn?.prompt}`);
  });

  it("an unlabeled agent() step's name is taken in the run: a start with it is refused with name_taken", { timeout: 45_000 }, async () => {
    const s = stores();
    const rules = [
      { match: "Look around", calls: [done("Looked.")], answer: "Looked." },
      by("lead", { match: "Start the helper", calls: [start("agent 1", "Help."), done("Tried.")], answer: "Tried." }),
      by("agent 1", { calls: [done("Helped.")], answer: "Helped." }),
    ];
    const script = scriptOf(`await agent('Look around.', { model: '${MODEL}' })
const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
return await lead.send('Start the helper.')`);
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
    assert.equal(run.result, "Tried.", run.logs.join("\n"));
    assert.equal(rowsOf(journal, "agent 1").length, 1, "the unlabeled step is agent 1");
    assert.equal(codeOf(callsOf(rowsOf(journal, "lead")[0], "start")[0]), "name_taken");
  });

  it("children stop when their parent's step is cancelled, and the run pauses with their lines open", { timeout: 45_000 }, async () => {
    const s = stores();
    const rules = [
      by("stuck", { hold: "never-opens", calls: [done("Never.")], answer: "Never." }),
      by("lead", { match: "Start the stuck helper", calls: [start("stuck", "Wait forever."), working], run: waitFor("never-there"), answer: "Working." }),
    ];
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
return await lead.send('Start the stuck helper.')`);
    const attempts: WorkflowAgentAttemptControl[] = [];
    const ended: Array<{ label: string; errorCode?: string }> = [];
    // The cancel a host sends for a step, once the child's turn has started: sous stop --step.
    const cancel = () =>
      attempts.find((attempt) => attempt.label === "lead")?.controller.abort(new WorkflowError("agent call cancelled by host", WorkflowErrorCode.AGENT_CANCELLED, { recoverable: true }));
    const outcome = await runOnEndpoint(
      rules,
      script,
      {
        onAgentAttempt: (attempt) => void attempts.push(attempt),
        onAgentStart: (event) => void (event.label === "stuck" && setTimeout(cancel, 300)),
        onAgentEnd: (event) => void ended.push({ label: event.label, ...(event.errorCode ? { errorCode: event.errorCode } : {}) }),
      },
      { queue: s.queue, children: s.children },
    ).then(() => undefined, (error: unknown) => error);
    assert.ok(outcome instanceof WorkflowError && outcome.code === WorkflowErrorCode.PAUSE_REQUESTED, `the run pauses on the cancelled step: ${String(outcome)}`);
    assert.deepEqual(ended.find((event) => event.label === "lead")?.errorCode, WorkflowErrorCode.AGENT_CANCELLED, "the lead's step was cancelled");
    const stuck = ended.find((event) => event.label === "stuck");
    assert.ok(stuck?.errorCode, `the child's turn was stopped, with no result: ${JSON.stringify(ended)}`);
    assert.deepEqual(s.ends(), [], "a paused run ends no child, for a resume");
  });
});
