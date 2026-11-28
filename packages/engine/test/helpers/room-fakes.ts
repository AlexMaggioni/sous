// A room's workflow on the fake programs: the rules for a member's turns, its turn lines, and a
// run that keeps the journal and the log.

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

/** A member's answer in today's turn schema. */
export const says = (messages: Array<[string, string]>, done: boolean, more: object = {}) => ({
  answer: { messages: messages.map(([to, text]) => ({ to, text })), done, ...more },
});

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
