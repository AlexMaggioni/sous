// What sous status and sous log print. A message is one line in the short thread and its whole
// text in the log. A route's command shows as passed or failed, a question a hands-off run
// refused shows as one nobody answered, or that a helper's starter answers, and a note from sous
// itself shows as from sous. A run's helpers show under it, and a run a schedule started names
// that schedule. It also says who gets a sous tell that names no member.

import { dirname } from "node:path";
import { alive, readMembers, readMessages, readRecord, readThread, runPaths, type Message, type Refused, type RunPaths, type RunRecord, type ThreadItem } from "./store.js";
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

/** A time in local time as YYYY-MM-DD HH:MM. */
export function local(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Who answers a question that a hands-off run refused: its helper's starter, or nobody. */
const answerer = (item: Refused) => (item.starter ? `${item.starter} answers in the person's place` : "nobody is available");

/** One line of the short thread. */
export function threadLine(item: ThreadItem): string {
  if ("note" in item) return `   sous: ${oneLine(item.note)}`;
  if ("nobody" in item) return `   ${item.from} -> ${PERSON}, ${answerer(item)}: ${oneLine(item.nobody)}`;
  if (!isMessage(item)) return `   ${item.from} -> ${item.to}: the command \`${oneLine(item.command.run, 50)}\` failed with exit code ${item.command.code}`;
  const how = [item.command ? "the command passed" : "", item.steered ? "delivered mid-turn" : "", item.approval ? "for approval" : ""].filter(Boolean);
  return `#${item.seq} ${item.from} -> ${item.to}${how.length ? ` (${how.join(", ")})` : ""}: ${oneLine(item.text)}`;
}

/** For each member, its last message to the person that nobody answered yet, in the thread's order. */
function unanswered(run: RunPaths): Message[] {
  const last = new Map<string, Message>();
  for (const m of readMessages(run)) if (m.to === PERSON && !m.read) last.set(m.from, m);
  return [...last.values()].sort((a, b) => a.seq - b.seq);
}

/** The question the person has to answer: the last message to the person that nobody answered yet. */
export function openQuestion(run: RunPaths): Message | undefined {
  return unanswered(run).at(-1);
}

/**
 * Each member's question that waits for the person, whatever the run's status: a run whose helper
 * runs still runs while a member waits for the person. A run that is done asks nothing.
 */
export function openQuestions(run: RunPaths): Message[] {
  return readRecord(run)?.status === "done" ? [] : unanswered(run);
}

/** Who gets a tell with no member: the asker, else the member at work, else the last one in the thread. */
export function receiverOf(run: RunPaths, record: RunRecord): string {
  const asker = openQuestion(run)?.from;
  if (asker !== undefined && Object.hasOwn(record.team.members, asker)) return asker;
  const working = Object.entries(readMembers(run)).find(([, state]) => state.running)?.[0];
  if (working !== undefined) return working;
  const last = readMessages(run).at(-1);
  for (const name of [last?.to, last?.from]) if (name !== undefined && Object.hasOwn(record.team.members, name)) return name;
  return record.team.start;
}

/** The run has a parent whose record is there, so the member that started it takes its questions. */
const hasStarter = (run: RunPaths, record: RunRecord) => record.parent !== undefined && readRecord(runPaths({ runs: dirname(run.dir) }, record.parent.run)) !== undefined;

/**
 * The questions that wait for the person: each member's open question, or in a run whose starter
 * takes its questions, only the approvals.
 */
export function personQuestions(run: RunPaths): Message[] {
  const record = readRecord(run);
  const open = openQuestions(run);
  return record && hasStarter(run, record) ? open.filter((m) => m.approval) : open;
}

/**
 * The run needs the person: a member waits for an answer or an approval, or the run waits. A run
 * whose starter takes its questions needs the person only for an approval.
 */
export function needsYou(run: RunPaths): boolean {
  const record = readRecord(run)!;
  if (hasStarter(run, record)) return personQuestions(run).length > 0;
  return openQuestions(run).length > 0 || shownStatus(record) === "waiting";
}

/** What the person is asked: an approval, or a question. */
const asked = (open: Message) => `${open.approval ? "waits for your approval" : "waits for you"}: ${open.text}`;

/** What `sous status --json` prints for a run. */
export function statusJson(run: RunPaths): Record<string, unknown> {
  const record = readRecord(run)!;
  const questions = openQuestions(run);
  const asks = (open: Message | undefined) => (open ? { question: open.text, ...(open.approval ? { approval: true } : {}) } : {});
  const members = Object.fromEntries(
    Object.entries(readMembers(run)).map(([name, state]) => [name, { sessionId: state.sessionId, running: state.running === true, turns: state.turns ?? 0, ...asks(questions.find((m) => m.from === name)) }]),
  );
  return { ...record, status: shownStatus(record), ...asks(questions.at(-1)), members, thread: readThread(run) };
}

/** What `sous status <run>` prints. */
export function statusText(run: RunPaths): string {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const lines = [`${record.id}  ${status}${record.workflow ? `  ${record.workflow.name}` : ""}`];
  if (record.schedule) lines.push(`Started by the schedule of ${record.schedule.workflow} at ${local(new Date(record.schedule.minute))}.`);
  lines.push(`folder: ${record.folder}${record.branch ? ` (branch ${record.branch})` : ""}`);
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
  const questions = openQuestions(run);
  if (status === "done") lines.push("", `result: ${record.result ?? ""}`);
  if (questions.length) lines.push("", ...questions.map((open) => `${open.from} ${asked(open)}`));
  else if (status === "waiting") lines.push("", "waits for you");
  if (status === "failed" || status === "stopped") lines.push("", `${status}: ${record.reason ?? ""}`);
  if (status === "interrupted") lines.push("", "interrupted: the worker ended without writing how the run ended. Its worker.log may say why.");
  return lines.join("\n");
}

/** One line of `sous status` for a run. A helper's line is indented by its depth, with its name before what it says. */
export function listLine(run: RunPaths, depth = 0, name?: string): string {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const open = openQuestions(run).at(-1);
  let said = status === "done" ? record.result : status === "failed" || status === "stopped" ? record.reason : record.brief;
  if (status === "running" && record.limit) said = `waiting for the usage limit until ${record.limit.until}`;
  if (open) said = open.approval ? `for approval: ${open.text}` : open.text;
  return `${"  ".repeat(depth)}${record.id}  ${status.padEnd(11)}  ${oneLine(`${name !== undefined ? `${name}: ` : ""}${said ?? ""}`, 70)}`;
}

/** The thread in full, for `sous log`, from the item at `from`. */
export function logEntries(run: RunPaths, from = 0): { text: string; count: number } {
  const items = readThread(run);
  const text = items
    .slice(from)
    .map((item) => {
      if ("note" in item) return `-- sous  ${item.at}\n${item.note}\n`;
      if ("nobody" in item) return `-- ${item.from} -> ${PERSON}, ${answerer(item)}  ${item.at}\n${item.nobody}\n`;
      if (!isMessage(item)) return `-- ${item.from} -> ${item.to}: the command \`${item.command.run}\` failed with exit code ${item.command.code}\n${item.command.output}\n`;
      const command = item.command ? `\n\n[the command \`${item.command.run}\` passed]\n${item.command.output}` : "";
      const how = item.steered ? "  (delivered mid-turn)" : item.approval ? "  (for approval)" : "";
      return `-- #${item.seq} ${item.from} -> ${item.to}  ${item.at}${how}\n${item.text}${command}\n`;
    })
    .join("\n");
  return { text, count: items.length };
}

/**
 * Whether the page may open a join of the member, and why not, in the words of sous join. Only a
 * missing member, a done run, a member with no session yet and a live join refuse. A working
 * member can be joined, since sous join waits for its turn to end.
 */
export function joinRefusal(run: RunPaths, record: RunRecord, member: string): { can: true } | { can: false; why: string } {
  const id = record.id;
  if (!Object.hasOwn(record.team.members, member)) return { can: false, why: `Run ${id} has no member ${member}. Its members: ${Object.keys(record.team.members).join(", ")}.` };
  if (shownStatus(record) === "done") return { can: false, why: `Run ${id} is done, so its members take no more turns. sous status ${id} --json gives their session ids.` };
  const state = readMembers(run)[member];
  if (!state?.sessionId) return { can: false, why: `${member} has no session in run ${id} yet, so there is nothing to join.` };
  if (state.hold && alive(state.hold.pid)) return { can: false, why: `Process ${state.hold.pid} holds the session of ${member} already.` };
  return { can: true };
}
