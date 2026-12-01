// The parts the children's tests share: a run's queue and child lines on files of their own, the
// rows and calls of a step, the fakes' rules for a child's turns, and the messages from a child.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJsonLines } from "../../src/json-file.js";
import type { RecordedCall } from "../../src/protocol/calls.js";
import type { QueuedMessage } from "../../src/protocol/queue.js";
import { openChildStore } from "../../src/runs/persistence/child-lines.js";
import { openMessageStore } from "../../src/runs/persistence/message-store.js";
import type { JournalEntry } from "../../src/workflow.js";
import { systemOf, type FakeLine } from "./fake-steps.js";

/** The run's queue and child lines on files of their own in `dir`, numbered `n`, what the queue
 *  stored, and the ends the child file holds. */
export function childStores(dir: string, n: number) {
  const messages = join(dir, `messages-${n}.jsonl`);
  const lines = join(dir, `children-${n}.jsonl`);
  return {
    queue: openMessageStore(messages),
    children: openChildStore(lines),
    file: lines,
    stored: (): QueuedMessage[] => (existsSync(messages) ? readJsonLines<QueuedMessage>(messages) : []),
    ends: () => (existsSync(lines) ? readJsonLines<{ kind: string }>(lines).filter((entry) => entry.kind === "end") : []),
  };
}

/** The rows of the step with this label, in call order. */
export const rowsOf = (journal: JournalEntry[], label: string) => journal.filter((row) => row.call?.label === label).sort((a, b) => a.index - b.index);

/** The calls of a row with this tool. */
export const callsOf = (row: JournalEntry | undefined, tool: string): RecordedCall[] => (row?.toolCalls ?? []).filter((call) => call.tool === tool);

/** The refusal code of a call's reply, when it was refused. */
export const codeOf = (call: RecordedCall | undefined) => (call?.reply.accepted === false ? call.reply.code : undefined);

export const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
export const working = { tool: "report", args: { status: "working" } };
export const start = (name: string, prompt: string, model?: string) => ({ tool: "start", args: { name, prompt, ...(model === undefined ? {} : { model }) } });
export const say = (to: string[], text: string) => ({ tool: "say", args: { to, text } });

/** A rule for the turns of the session or child with this label. */
export const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The fakes' turn lines of the session or child with this label. */
export const linesOf = (lines: FakeLine[], label: string) => lines.filter((line) => new RegExp(`Task label: ${label}\\b`).test(systemOf(line) ?? ""));

/** The messages stored from the child `name` with this event. */
export const from = (stored: QueuedMessage[], name: string, event: string) =>
  stored.filter((message) => message.from.kind === "child" && message.from.session.label === name && message.from.event === event);
