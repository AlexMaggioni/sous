// A room's workflow on the fake programs: the rules for a member's turns, its turn lines, and a
// run that keeps the journal and the log. A member speaks with say and ends its turn with report,
// calls the fake makes to the endpoint onFakes gives.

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

/**
 * A member's turn: a say for each message, `[to, text]` with `to` a member's label or "all", then
 * a report, done or working. `decision` or `next` in `more` give the report the decider's result,
 * `{ decision, next }`, with null for the one left out.
 */
export const says = (messages: Array<[string, string]>, done: boolean, more: { decision?: unknown; next?: unknown } = {}) => ({
  calls: [
    ...messages.map(([to, text]) => ({ tool: "say", args: { to: to === "all" ? "all" : [to], text } })),
    { tool: "report", args: { status: done ? "done" : "working", ...("decision" in more || "next" in more ? { result: { decision: more.decision ?? null, next: more.next ?? null } } : {}) } },
  ],
});

/** What a runner's request offers a turn: say and report, as a program calls them. */
interface Speaking {
  say?(args: never): unknown;
  report?(args: never): unknown;
}

/**
 * A member's turn on a runner of a test's own: says's calls, made through the request's say and
 * report. It gives blank text, so the runner adds no report of its own.
 */
export function speak(request: Speaking, messages: Array<[string, string]>, done: boolean, more: { decision?: unknown; next?: unknown } = {}): string {
  for (const call of says(messages, done, more).calls) (call.tool === "say" ? request.say : request.report)?.call(request, call.args as never);
  return "";
}

/** The line that gives the schema of a turn's report, at the end of the note of a turn with a schema. */
const SCHEMA_LINE = new RegExp(`(^|\\n\\n)${WORDS.schemaNote} [^\\n]*$`, "m");

/** Whether a room turn's text gives the schema of its report. Only the decider's turns have one. */
export const hasSchema = (text: string): boolean => SCHEMA_LINE.test(text);

/**
 * A room turn's text with the line that gives the schema of the turn's report taken off. Sous adds
 * that line at the end of the note of each turn with a schema, apart from the room's words: the
 * decider's turns have one, and the other members' turns have none.
 */
export function withoutSchema(text: string): string {
  return text.replace(SCHEMA_LINE, "");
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
