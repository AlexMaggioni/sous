// The parts capstone 3 of ACCEPTANCE.md, a lead and its helpers, shares between its stand-in test
// (test/capstone-helpers.test.ts) and its live test (test/live/capstone-helpers.test.ts): the
// workflow both run, and readers of the run's child lines and message store.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FUNCTIONS } from "./calculator.js";

/** The lead's prompt, as capstone 3's workflow gives it. */
export const PROMPT =
  'calc.js has five functions, add, subtract, multiply, divide and power, and each has one wrong line. calc-test.js has a test for each, and npm test runs them. Fix them with five helpers: call start five times, one helper per function, named fix-add, fix-subtract, fix-multiply, fix-divide and fix-power. Each helper\'s prompt tells it to fix only its own function\'s one line in calc.js, to edit that line alone and never with a command that changes each matching line of the file, since a fixed line in another function may read the same, to change no other file, and to report done. fix-add\'s prompt also tells it to call say first, with to ["fix-subtract"] and a one-line note that it fixes add, before it fixes anything, and to go on with its fix whatever say answers. Do not fix anything yourself. After the five starts, end your turn with a working report. When your messages do not yet hold all five helpers\' results, report working again. Once all five have reported, run npm test and report done with its last line.';

/**
 * Capstone 3's workflow, with `model` for the lead and its grant: proof/last/capstones/3.js, with
 * its comment lines left out, is this text for 'claude/haiku'.
 */
export const WORKFLOW = (model: string) => `export const meta = { name: 'helpers', description: 'A lead starts a helper for each broken function of the calculator', place: 'folder' }
const lead = session({ label: 'lead', model: '${model}', effort: 'low', can: { start: { max: 5, model: '${model}' } } })
return await lead.send(${JSON.stringify(PROMPT)})`;

/** The five helpers' names, one per function of the calculator. */
export const HELPERS = FUNCTIONS.map((name) => `fix-${name}`);

/** A step as `sous show --json` lists it. */
export interface ShownStep {
  label: string;
  status: string;
  parent?: { label: string; turn: number };
}

/** A line of the run's child lines: a child that `start` made, or its end. */
export interface ChildEntry {
  kind: "line" | "end";
  line?: { name: string; parent: { label: string } };
  name?: string;
  how?: string;
}

/** A message in the run's store, as the engine's QueuedMessage has it. */
export interface StoredMessage {
  id: string;
  from: { kind: "person" } | { kind: "agent" | "child"; session: { label: string }; event?: string };
  to: { label: string };
  text: string;
}

function jsonLines<T>(file: string): T[] {
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
    : [];
}

/** The run's child lines, as `<records>/<runId>.children.jsonl` keeps them. */
export const childEntries = (records: string, runId: string): ChildEntry[] => jsonLines(join(records, `${runId}.children.jsonl`));

/** Every message the run stored, as `<records>/<runId>.messages.jsonl` keeps them, delivered or not. */
export const storedMessages = (records: string, runId: string): StoredMessage[] => jsonLines(join(records, `${runId}.messages.jsonl`));

/** The label of a message's sender, or "person". */
export const senderOf = (message: { from: StoredMessage["from"] }): string => (message.from.kind === "person" ? "person" : message.from.session.label);
