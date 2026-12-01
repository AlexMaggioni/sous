// `say` on a plain send (DESIGN "The tools", "The queue", "Grants"; scenarios 13 and 14 of
// ACCEPTANCE.md). A say the grant allows is accepted, and its message is stored in the run's queue
// once the sending turn's row is kept. The recipient reads it in the note block of its next turn,
// and that turn's row lists it as delivered. A say out of reach is refused with outside_grant, and
// stores nothing. A say from one of the program's own subagents counts as its session's and keeps
// the subagent's id. An attempt whose program dies stores nothing, and the turn runs again.
//
// The steps run on the fake programs with the run's endpoint open, since a step on `inner` never
// reaches the endpoint, and with the run's message store on a file of its own.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { readJsonLines } from "../src/json-file.js";
import type { RecordedCall } from "../src/protocol/calls.js";
import type { QueuedMessage } from "../src/protocol/queue.js";
import { reachLine, WORDS } from "../src/protocol/words.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import type { JournalEntry } from "../src/workflow.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const base = mkdtempSync(join(tmpdir(), "sous-say-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

/** A message store on a file of its own, and the messages stored in it so far. */
function store() {
  const file = join(base, `messages-${++files}.jsonl`);
  return { queue: openMessageStore(file), stored: (): QueuedMessage[] => (existsSync(file) ? readJsonLines<QueuedMessage>(file) : []) };
}

/** The rows of the step with this label, in call order. */
const rowsOf = (journal: JournalEntry[], label: string) => journal.filter((row) => row.call?.label === label).sort((a, b) => a.index - b.index);

/** The calls of a row with this tool. */
const callsOf = (row: JournalEntry | undefined, tool: string): RecordedCall[] => (row?.toolCalls ?? []).filter((call) => call.tool === tool);

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });

/** Reviewer first, then lead, whose can.say names reviewer, then reviewer's next turn. */
const pair = (model: string) =>
  scriptOf(`const reviewer = session({ label: 'reviewer', model: '${model}' })
const lead = session({ label: 'lead', model: '${model}', can: { say: [reviewer] } })
await reviewer.send('Read the code of add.')
await lead.send('Plan the fix of add.')
return await reviewer.send('Review the plan.')`);

describe("say", () => {
  it("a granted say reaches the reviewer's next turn, and that row lists the lead's message as delivered", async () => {
    const { queue, stored } = store();
    const rules = [
      { match: "Read the code", calls: [done("Read.")], answer: "Read." },
      { match: "Plan the fix", calls: [{ tool: "say", args: { to: ["reviewer"], text: "The fix needs a test." } }, done("Planned.")], answer: "Planned." },
      { match: "Review the plan", calls: [done("Reviewed.")], answer: "Reviewed." },
    ];
    const { run, journal, lines } = await runOnEndpoint(rules, pair("claude/haiku"), {}, { queue });
    assert.equal(run.result, "Reviewed.", run.logs.join("\n"));

    const [say] = callsOf(rowsOf(journal, "lead")[0], "say");
    assert.deepEqual(say?.reply, { accepted: true, text: "Sent to reviewer. It reads it at the start of its next turn." });
    assert.equal(say?.reply.text, WORDS.said(["reviewer"]));
    const id = say?.message?.id;
    assert.ok(typeof id === "string" && id.length > 0, "the accepted say names its message");

    const [first, next] = rowsOf(journal, "reviewer");
    assert.equal(first?.deliveries, undefined, "the reviewer's turn before the say reads no message");
    const lead = say!.session;
    assert.equal(lead.label, "lead");
    assert.deepEqual(next?.deliveries, [{ id, from: { kind: "agent", session: lead }, text: "The fix needs a test.", order: 0 }]);
    const turn = lines.find((line) => line.prompt.includes("Review the plan"));
    assert.ok(turn?.prompt.includes(`From lead:\nThe fix needs a test.`), `the reviewer's note block holds the message:\n${turn?.prompt}`);
    assert.equal(stored().length, 1, "the store holds the one message");
    assert.deepEqual(queue.undelivered(stored()[0]!.to), [], "nothing waits for the reviewer now");
  });

  it("the reviewer's say back is refused with outside_grant, since the grant is one way", async () => {
    const { queue, stored } = store();
    const rules = [
      { match: "Read the code", calls: [done("Read.")], answer: "Read." },
      { match: "Plan the fix", calls: [{ tool: "say", args: { to: ["reviewer"], text: "The fix needs a test." } }, done("Planned.")], answer: "Planned." },
      { match: "Review the plan", calls: [{ tool: "say", args: { to: ["lead"], text: "Agreed." } }, done("Reviewed.")], answer: "Reviewed." },
    ];
    const { run, journal } = await runOnEndpoint(rules, pair("claude/haiku"), {}, { queue });
    assert.equal(run.result, "Reviewed.", run.logs.join("\n"));

    const [, next] = rowsOf(journal, "reviewer");
    const [back] = callsOf(next, "say");
    assert.equal(back?.reply.accepted, false, "the reviewer has no grant to say to lead");
    assert.equal((back?.reply as { code?: string }).code, "outside_grant");
    assert.ok(back?.reply.text.endsWith(reachLine([])), `the reply ends with the reviewer's reach: ${back?.reply.text}`);
    assert.equal(back?.message, undefined, "a refused say sends no message");
    assert.equal(next?.recoveries?.refusedCalls, 1);
    assert.deepEqual(
      stored().map((message) => [message.from.kind === "agent" ? message.from.session.label : message.from.kind, message.to.label]),
      [["lead", "reviewer"]],
      "only the lead's message is stored",
    );
  });

  it("a start with no can and a say out of reach are refused, neither step fails, the rows count two refused calls, and no message is stored", async () => {
    const { queue, stored } = store();
    const script = scriptOf(`const lead = session({ label: 'lead', model: 'claude/haiku' })
const impl = session({ label: 'impl', model: 'claude/haiku' })
await lead.send('Plan the fix of add.')
return await impl.send('Fix add.')`);
    const rules = [
      { match: "Plan the fix", calls: [done("Planned.")], answer: "Planned." },
      {
        match: "Fix add",
        calls: [{ tool: "start", args: { name: "helper", prompt: "Run the tests." } }, { tool: "say", args: { to: ["lead"], text: "Done soon." } }, done("Fixed.")],
        answer: "Fixed.",
      },
    ];
    const { run, journal } = await runOnEndpoint(rules, script, {}, { queue });
    assert.equal(run.result, "Fixed.", run.logs.join("\n"));
    assert.equal(rowsOf(journal, "lead").length, 1, "the lead's step ended with its row kept");
    const [impl] = rowsOf(journal, "impl");
    const refused = (impl?.toolCalls ?? []).filter((call) => !call.reply.accepted);
    assert.deepEqual(
      refused.map((call) => [call.tool, (call.reply as { code?: string }).code]),
      [
        ["start", "outside_grant"],
        ["say", "outside_grant"],
      ],
    );
    for (const call of refused) assert.ok(call.reply.text.endsWith(` ${reachLine([])}`), `the ${call.tool} reply ends with impl's reach: ${call.reply.text}`);
    assert.equal(impl?.recoveries?.refusedCalls, 2);
    assert.deepEqual(stored(), [], "no message is stored");
  });

  for (const [program, model] of PROGRAMS) {
    it(`a say from a subagent counts as its session's and keeps the subagent's id (${program})`, async () => {
      const { queue, stored } = store();
      const rules = [
        { match: "Read the code", calls: [done("Read.")], answer: "Read." },
        {
          match: "Plan the fix",
          calls: [done("Planned.")],
          subagent: { type: "general-purpose", description: "Look at add", calls: [{ tool: "say", args: { to: ["reviewer"], text: "add has no test." } }], text: "Looked." },
          answer: "Planned.",
        },
        { match: "Review the plan", calls: [done("Reviewed.")], answer: "Reviewed." },
      ];
      const { run, journal } = await runOnEndpoint(rules, pair(model), {}, { queue });
      assert.equal(run.result, "Reviewed.", run.logs.join("\n"));

      const [lead] = rowsOf(journal, "lead");
      const [say] = callsOf(lead, "say");
      assert.equal(say?.reply.accepted, true, `the subagent's say is accepted: ${JSON.stringify(say?.reply)}`);
      const subagent = say?.subagent;
      assert.ok(typeof subagent === "string" && subagent.length > 0, `the call keeps the subagent's id: ${JSON.stringify(say)}`);
      assert.ok(lead?.subagents?.some((one) => one.id === subagent), `the row's subagents name it: ${JSON.stringify(lead?.subagents)}`);
      assert.equal(say?.session.label, "lead", "the call counts as the lead's session's");

      const [, next] = rowsOf(journal, "reviewer");
      assert.deepEqual(next?.deliveries, [{ id: say!.message!.id, from: { kind: "agent", session: say!.session, subagent }, text: "add has no test.", order: 0 }]);
      assert.equal(stored().length, 1);
    });
  }

  it("a lead's message stored before a crash of its row's write is not stored; the turn runs again", async () => {
    const { queue, stored } = store();
    const script = scriptOf(`const reviewer = session({ label: 'reviewer', model: 'claude/haiku' })
const lead = session({ label: 'lead', model: 'claude/haiku', can: { say: [reviewer] } })
await lead.send('Plan the fix of add.', { retries: 1 })
return await reviewer.send('Review the plan.')`);
    const rules = [
      // The first attempt says, then its program dies before the turn ends, so no row is kept.
      { match: "Plan the fix", times: 1, calls: [{ tool: "say", args: { to: ["reviewer"], text: "From the attempt that died." } }], run: "kill -9 $PPID", answer: "Planned." },
      { match: "Plan the fix", calls: [{ tool: "say", args: { to: ["reviewer"], text: "From the kept attempt." } }, done("Planned.")], answer: "Planned." },
      { match: "Review the plan", calls: [done("Reviewed.")], answer: "Reviewed." },
    ];
    const { run, journal, lines } = await runOnEndpoint(rules, script, {}, { queue });
    assert.equal(run.result, "Reviewed.", run.logs.join("\n"));
    assert.equal(lines.filter((line) => line.prompt.includes("Plan the fix")).length, 2, "the turn ran again after the attempt that died");

    assert.deepEqual(
      stored().map((message) => message.text),
      ["From the kept attempt."],
      "the store holds the kept attempt's message alone",
    );
    const [lead] = rowsOf(journal, "lead");
    const [review] = rowsOf(journal, "reviewer");
    assert.deepEqual(review?.deliveries?.map((delivery) => [delivery.id, delivery.text]), [[callsOf(lead, "say")[0]?.message?.id, "From the kept attempt."]]);
  });
});
