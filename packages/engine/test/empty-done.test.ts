// An accepted done report ends its step. On a step with no schema, a done report with no result
// gives the turn's last text, and when the turn wrote no text the step returns the empty string:
// it does not fail with AGENT_EMPTY_OUTPUT, and no try runs again. A room member's send with `in`
// is such a step (scenario 1 of the engine protocol's ACCEPTANCE.md, as the live run on Codex
// showed it: a ran /canary, sent the word with say, reported done and wrote nothing). A turn that
// ends with no report and no text still fails with AGENT_EMPTY_OUTPUT.
//
// Each run gives a failed step two more tries, as the worker does, so one turn means no retry.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { fakePlace, plantSkill } from "./helpers/fake-steps.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";
import { linesOf, plain, run, turn } from "./helpers/room-fakes.js";

const DONE = { tool: "report", args: { status: "done" } };
const WORD_SCHEMA = "{ type: 'object', properties: { word: { type: 'string' } }, required: ['word'] }";

/** The report calls of a call's journal rows, with their arguments and whether sous took them. */
const reportsOf = (rows: Array<{ toolCalls?: Array<{ tool: string; args: unknown; reply: { accepted: boolean } }> }>) =>
  rows.flatMap((row) => row.toolCalls ?? []).filter((call) => call.tool === "report").map((call) => [call.args, call.reply.accepted]);

for (const [program, model] of PROGRAMS) {
  describe(`a done report with no result and no text, on ${program}`, () => {
    it("ends a step with no schema, which returns the empty string after one turn", async () => {
      const rules = [{ match: "Tidy the notes", calls: [DONE], answer: "" }];
      const { run: ran, journal, lines } = await runOnEndpoint(rules, scriptOf(`return { result: await agent('Tidy the notes.', { label: 'tidy', model: '${model}' }) }`), { agentRetries: 2 });

      assert.deepEqual(plain(ran.result), { result: "" }, ran.logs.join("\n"));
      assert.equal(lines.length, 1, "the step ran one turn, and no try ran again");
      assert.equal(journal.length, 1, "the step has one journal row");
      assert.deepEqual(reportsOf(journal), [[{ status: "done" }, true]], "the row holds the report");
    });

    it("ends a room member's send with in, and the talk goes on to its decision", async () => {
      const place = fakePlace([
        turn("a", null, { match: "^[/$]canary", calls: [{ tool: "say", args: { to: ["b"], text: "PLUM-47" } }, DONE], answer: "" }),
        turn("a", null, { calls: [DONE], answer: "Nothing to add." }),
        turn("b", null, { calls: [{ tool: "report", args: { status: "done", result: { decision: { word: "PLUM-47" }, next: null } } }], answer: "Decided." }),
      ]);
      plantSkill(place, "canary");
      const body = `const a = session({ label: 'a', model: '${model}' })
const b = session({ label: 'b', model: '${model}' })
const r = room({ name: 'word', goal: 'Member a knows a code word. Get it to b, who returns it.', members: [a, b], decider: b, schema: ${WORD_SCHEMA} })
const sent = await a.send('/canary', { in: r })
const talk = await r.talk()
return { sent, ended: talk.ended, decision: talk.decision, transcript: talk.transcript }`;
      const { result, journal, logs } = await run(place, body, { agentRetries: 2 });

      const got = plain(result.result) as { sent: unknown; ended: string; decision: unknown; transcript: Array<{ from: string; to: string; text: string }> };
      assert.equal(got.sent, "", logs.join("\n"));
      assert.equal(got.ended, "decided");
      assert.deepEqual(got.decision, { word: "PLUM-47" });
      assert.ok(got.transcript.some((message) => message.from === "a" && message.to === "b" && message.text === "PLUM-47"), JSON.stringify(got.transcript));
      const commands = linesOf(place, "a").filter((line) => (line.texts?.at(-1) ?? line.prompt).match(/^[/$]canary/));
      assert.equal(commands.length, 1, "a's command ran one turn, and no try ran again");
      const send = journal.find((row) => row.call?.label === "a");
      assert.ok(send, "a's send has a journal row");
      assert.deepEqual(reportsOf([send]), [[{ status: "done" }, true]], "a's send row holds the report");
    });

    // A step that runs until done gets the stop hook on a silent turn, so only a step with until
    // "turn" ends a turn with no report and reads its text.
    it("a turn with no report and no text still fails with AGENT_EMPTY_OUTPUT", async () => {
      const rules = [{ match: "Tidy the notes", calls: [], answer: "" }];
      await assert.rejects(runOnEndpoint(rules, scriptOf(`return await agent('Tidy the notes.', { label: 'tidy', model: '${model}', until: 'turn' })`)), (error: unknown) => {
        assert.ok(error instanceof WorkflowError, String(error));
        assert.equal((error.details as { code?: unknown } | undefined)?.code, WorkflowErrorCode.AGENT_EMPTY_OUTPUT, error.message);
        return true;
      });
    });
  });
}
