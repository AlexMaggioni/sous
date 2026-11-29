// A Codex command that runs no turn of the session's own agent is a silent turn (DESIGN, "Where
// sous's own words go"). /goal alone and /goal clear call no model, /compact calls one only to
// summarize the session, and a review runs in a review thread of its own, so none of them can make
// a report. A step that needs no report ends with the command's answer and gets no status
// question. A step with a schema, or one that runs until done, gets the status question as its
// next turn, in the same session and as its own words, never the command again, and the agent's
// report in that turn ends the step. With maxRepairs 0 the silent turn fails the step at once.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { openEndpoint } from "../src/protocol/endpoint.js";
import { WORDS } from "../src/protocol/words.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow, type JournalEntry } from "../src/workflow.js";
import { fakePlace, onFakes } from "./helpers/fake-steps.js";
import { scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "codex/gpt-6.1-sol";
const REVIEW = "No problems found in the changes.";
const SCHEMA = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
const REPORTED = { summary: "The session is ready." };

/** The status question's turn reports done with REPORTED. Every other turn on the thread answers in words. */
const RULES = [
  { match: "Call mcp__sous__report with your status", calls: [{ tool: "report", args: { status: "done", result: REPORTED } }], answer: "Reported." },
  { match: "^/review", answer: REVIEW },
  { answer: "Done." },
];

/** Each command and the answer a step that needs no report ends with. */
const ANSWERS: Array<[string, string]> = [
  ["/compact", "Context compacted"],
  ["/goal", "No goal set"],
  ["/goal clear", "No goal set"],
  ["/review", REVIEW],
  ["/review focus on the tests", REVIEW],
];

/** One line of the fake's log: a turn, a review, a compact or a report. */
interface Line {
  sessionId?: string;
  prompt?: string;
  texts?: string[];
  outcome?: string;
  review?: unknown;
  compact?: boolean;
}

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { result?: unknown; code?: string; message?: string };

/** Runs one step on the Codex stand-in with the endpoint open, and gives the script's value, its journal rows and every log line. */
async function runCommand(command: string, options: string) {
  const place = fakePlace(RULES);
  const endpoint = await openEndpoint();
  const agent = createSteps(onFakes(place, { endpoint }));
  const script = scriptOf(
    `try { return { result: await agent(${JSON.stringify(command)}, { label: 'cmd', model: '${MODEL}'${options} }) } } catch (error) { return { code: error.code, message: error.message } }`,
  );
  const journal: JournalEntry[] = [];
  try {
    const run = await runWorkflow(script, { agent, persistLogs: false, cwd: place.cwd, onAgentJournal: (entry) => journal.push(entry) });
    const log = join(place.dir, "fake.log");
    const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line) : [];
    return { value: plain(run.result), logs: run.logs.join("\n"), journal, lines };
  } finally {
    await agent.dispose();
    await endpoint.close();
  }
}

/** The text a turn ended with: its last text item, since the note goes before the prompt. */
const lastText = (line: Line) => line.texts?.at(-1) ?? line.prompt ?? "";

/** The turns that sent the status question. */
const questions = (lines: Line[]) => lines.filter((line) => line.outcome !== undefined && lastText(line) === WORDS.statusQuestion);

/** How many times the command itself reached the program: a review, a compact, or a turn with the command as its text. */
function commandRuns(command: string, lines: Line[]): number {
  if (command === "/compact") return lines.filter((line) => line.compact).length;
  if (command.startsWith("/review")) return lines.filter((line) => line.review !== undefined).length;
  return lines.filter((line) => line.outcome !== undefined && lastText(line).startsWith("/")).length;
}

describe("a Codex command that runs no turn of the session's agent, on a step that needs no report", () => {
  for (const [command, answer] of ANSWERS) {
    it(`${command} ends with the command's answer and sends no status question`, async () => {
      const { value, logs, lines } = await runCommand(command, ", until: 'turn'");

      assert.deepEqual(value, { result: answer }, logs);
      assert.equal(commandRuns(command, lines), command.startsWith("/goal") ? 0 : 1, "the command ran once");
      assert.equal(questions(lines).length, 0, "no status question");
    });
  }
});

for (const [command] of [["/compact"], ["/review"], ["/review focus on the tests"], ["/goal"], ["/goal clear"]] as const) {
  describe(`${command} on a step that needs a report`, () => {
    for (const [name, options] of [
      ["with a schema", `, until: 'turn', schema: ${JSON.stringify(SCHEMA)}`],
      ["until done", ""],
    ] as const) {
      it(`${name} gets the status question in the same session, never the command again, and ends on its report`, async () => {
        const { value, logs, journal, lines } = await runCommand(command, options);

        assert.deepEqual(value, { result: REPORTED }, `${logs}\n${JSON.stringify(value)}`);
        const asked = questions(lines);
        assert.equal(asked.length, 1, "one status question");
        assert.equal(commandRuns(command, lines), command.startsWith("/goal") ? 0 : 1, "the command ran once");
        // The command's row and the status question's row name one session, the one the status question went to.
        assert.deepEqual(
          journal.map((row) => row.session?.sessionId),
          [asked[0]?.sessionId, asked[0]?.sessionId],
        );
        assert.deepEqual(
          journal.map((row) => row.recoveries?.statusQuestions ?? 0),
          [0, 1],
        );
      });
    }

    it("with maxRepairs 0 and a schema, fails at once with NO_REPORT", async () => {
      const { value, logs, lines } = await runCommand(command, `, until: 'turn', maxRepairs: 0, schema: ${JSON.stringify(SCHEMA)}`);

      assert.equal(value.code, "NO_REPORT", `${logs}\n${JSON.stringify(value)}`);
      assert.match(value.message ?? "", /maxRepairs/);
      assert.equal(questions(lines).length, 0, "no status question");
    });
  });
}
