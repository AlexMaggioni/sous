// A room's workflow on the fake programs: the rules for a member's turns, its turn lines, and a
// run that keeps the journal and the log. A member's answer is the result of its report, which
// reaches the endpoint onFakes gives.

import assert from "node:assert/strict";
import { WORDS } from "../../src/protocol/words.js";
import { createSteps } from "../../src/steps/steps.js";
import { runWorkflow, type JournalEntry, type WorkflowRunOptions } from "../../src/workflow.js";
import { onFakes, systemOf, type FakeLine, type FakePlace } from "./fake-steps.js";

const META = "export const meta = { name: 'rooms', description: 'sessions in a room' }";

/** A JSON copy of a value from the workflow's realm. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A rule for the turns of the member `label`, in round `round` when it is given. */
export const turn = (label: string, round: number | null, fields: object) => ({
  system: `Task label: ${label}\\b`,
  ...(round === null ? {} : { match: `^Round ${round}\\.` }),
  ...fields,
});

/** A member's answer in the turn schema, which the fake's report carries as its result. */
export const says = (messages: Array<[string, string]>, done: boolean, more: object = {}) => ({
  answer: { messages: messages.map(([to, text]) => ({ to, text })), done, ...more },
});

/**
 * A room turn's text with the line that gives the schema of the turn's report taken off. Sous adds
 * that line at the end of the note of each turn with a schema, apart from the room's words. It
 * fails when the text has no such line.
 */
export function withoutSchema(text: string): string {
  const line = new RegExp(`(^|\\n\\n)${WORDS.schemaNote} [^\\n]*$`, "m");
  assert.match(text, line, `the note gives the report's schema:\n${text}`);
  return text.replace(line, "");
}

/** A turn line's texts with the schema line taken off its note, the first of its texts. */
export const wordsOf = (line: FakeLine | undefined): string[] | undefined => (line?.texts ? [withoutSchema(line.texts[0]!), ...line.texts.slice(1)] : undefined);

/** The turn lines of the member `label`. */
export const linesOf = (place: FakePlace, label: string): FakeLine[] => place.lines().filter((line) => new RegExp(`Task label: ${label}\\b`).test(systemOf(line) ?? ""));

/** Runs a workflow whose body is `body`, on the fakes unless `agent` says otherwise. */
export async function run(place: FakePlace, body: string, extra: Partial<WorkflowRunOptions> = {}, agent = createSteps(onFakes(place))) {
  const journal: JournalEntry[] = [];
  const logs: string[] = [];
  try {
    const result = await runWorkflow(`${META}\n${body}`, {
      agent,
      persistLogs: false,
      cwd: place.cwd,
      onAgentJournal: (entry) => journal.push(entry),
      onLog: (message) => logs.push(message),
      ...extra,
    });
    return { result, journal, logs };
  } finally {
    await agent.dispose();
  }
}
