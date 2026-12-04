// What sous2 status and sous2 log print. A message is one line in the short thread and its whole
// text in the log. A route's command shows as passed or failed, a question a hands-off run
// refused shows as one nobody answered, and a note from sous2 itself shows as from sous. A run's
// helpers show under it.

import { dirname } from "node:path";
import { alive, readMembers, readRecord, readThread, runPaths, type Message, type RunPaths, type RunRecord, type ThreadItem } from "./store.js";
import { PERSON } from "./workflow.js";

/** A run's status, or interrupted when the record says running and its worker is gone. */
export type Shown = RunRecord["status"] | "interrupted";

export function shownStatus(record: RunRecord): Shown {
  if (record.status !== "running" || record.pid === undefined) return record.status;
  return alive(record.pid) ? "running" : "interrupted";
}

const oneLine = (text: string, width = 90) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > width ? `${flat.slice(0, width - 3)}...` : flat;
};

const isMessage = (item: ThreadItem): item is Message => "seq" in item;

/** One line of the short thread. */
export function threadLine(item: ThreadItem): string {
  if ("note" in item) return `   sous: ${oneLine(item.note)}`;
  if ("nobody" in item) return `   ${item.from} -> ${PERSON}, nobody is available: ${oneLine(item.nobody)}`;
  if (!isMessage(item)) return `   ${item.from} -> ${item.to}: the command \`${oneLine(item.command.run, 50)}\` failed with exit code ${item.command.code}`;
  const how = [item.command ? "the command passed" : "", item.steered ? "delivered mid-turn" : "", item.approval ? "for approval" : ""].filter(Boolean);
  return `#${item.seq} ${item.from} -> ${item.to}${how.length ? ` (${how.join(", ")})` : ""}: ${oneLine(item.text)}`;
}

/** The question the person has to answer: the last message to the person that nobody answered yet. */
export function openQuestion(run: RunPaths): Message | undefined {
  return readThread(run)
    .filter(isMessage)
    .filter((m) => m.to === PERSON && !m.read)
    .at(-1);
}

/** The question a waiting run asks, as text. */
export function question(run: RunPaths): string | undefined {
  return openQuestion(run)?.text;
}

/** What the person is asked: an approval, or a question. */
const asked = (open: Message) => `${open.approval ? "waits for your approval" : "waits for you"}: ${open.text}`;

/** What `sous2 status --json` prints for a run. */
export function statusJson(run: RunPaths): Record<string, unknown> {
  const record = readRecord(run)!;
  const members = Object.fromEntries(Object.entries(readMembers(run)).map(([name, state]) => [name, { sessionId: state.sessionId, running: state.running === true, turns: state.turns ?? 0 }]));
  const open = record.status === "waiting" ? openQuestion(run) : undefined;
  return { ...record, status: shownStatus(record), ...(open ? { question: open.text, ...(open.approval ? { approval: true } : {}) } : {}), members, thread: readThread(run) };
}

/** What `sous2 status <run>` prints. */
export function statusText(run: RunPaths): string {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const lines = [`${record.id}  ${status}${record.workflow ? `  ${record.workflow.name}` : ""}`, `folder: ${record.folder}${record.branch ? ` (branch ${record.branch})` : ""}`];
  if (record.parent) lines.push(`helper ${record.parent.name} of ${record.parent.member} in run ${record.parent.run}`);
  const members = readMembers(run);
  const working = Object.keys(members).filter((name) => members[name]!.running);
  const held = Object.keys(members).filter((name) => members[name]!.hold && alive(members[name]!.hold!.pid));
  if (status === "running" && working.length) lines.push(`working: ${working.join(", ")}`);
  if (held.length) lines.push(`held by the person: ${held.join(", ")}`);
  if (status === "running" && record.limit) lines.push(`${record.limit.member}: waiting for the usage limit until ${record.limit.until}`);
  for (const [name, state] of Object.entries(members)) if (state.folder && state.folder !== record.folder) lines.push(`${name} works in ${state.folder}${state.branch ? ` (branch ${state.branch})` : ""}`);
  const helpers = (record.helpers ?? []).flatMap((helper) => {
    const child = readRecord(runPaths({ runs: dirname(run.dir) }, helper.id));
    return child ? [`  ${helper.name}  ${helper.id}  ${shownStatus(child)}`] : [];
  });
  if (helpers.length) lines.push("helpers:", ...helpers);
  lines.push("", ...readThread(run).map(threadLine));
  const open = status === "waiting" ? openQuestion(run) : undefined;
  if (status === "done") lines.push("", `result: ${record.result ?? ""}`);
  if (status === "waiting") lines.push("", open ? asked(open) : "waits for you");
  if (status === "failed" || status === "stopped") lines.push("", `${status}: ${record.reason ?? ""}`);
  if (status === "interrupted") lines.push("", "interrupted: the worker ended without writing how the run ended. Its worker.log may say why.");
  return lines.join("\n");
}

/** One line of `sous2 status` for a run. A helper's line is indented by its depth, with its name before what it says. */
export function listLine(run: RunPaths, depth = 0, name?: string): string {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const open = status === "waiting" ? openQuestion(run) : undefined;
  let said = status === "done" ? record.result : status === "failed" || status === "stopped" ? record.reason : record.brief;
  if (open) said = open.approval ? `for approval: ${open.text}` : open.text;
  if (status === "running" && record.limit) said = `waiting for the usage limit until ${record.limit.until}`;
  return `${"  ".repeat(depth)}${record.id}  ${status.padEnd(11)}  ${oneLine(`${name !== undefined ? `${name}: ` : ""}${said ?? ""}`, 70)}`;
}

/** The thread in full, for `sous2 log`, from the item at `from`. */
export function logEntries(run: RunPaths, from = 0): { text: string; count: number } {
  const items = readThread(run);
  const text = items
    .slice(from)
    .map((item) => {
      if ("note" in item) return `-- sous  ${item.at}\n${item.note}\n`;
      if ("nobody" in item) return `-- ${item.from} -> ${PERSON}, nobody is available  ${item.at}\n${item.nobody}\n`;
      if (!isMessage(item)) return `-- ${item.from} -> ${item.to}: the command \`${item.command.run}\` failed with exit code ${item.command.code}\n${item.command.output}\n`;
      const command = item.command ? `\n\n[the command \`${item.command.run}\` passed]\n${item.command.output}` : "";
      const how = item.steered ? "  (delivered mid-turn)" : item.approval ? "  (for approval)" : "";
      return `-- #${item.seq} ${item.from} -> ${item.to}  ${item.at}${how}\n${item.text}${command}\n`;
    })
    .join("\n");
  return { text, count: items.length };
}
