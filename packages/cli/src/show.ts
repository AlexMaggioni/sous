// What sous status and sous log print. A message is one line in the short thread and its whole
// text in the log. A route's command shows as passed or failed, a question a hands-off run
// refused shows as one nobody answered, or that a helper's starter answers, and a note from sous
// itself shows as from sous. A message a member's sous tell wrote names that member, as the page
// does: the member that started the run alone, and a member of another run with its run. A run's
// helpers show under it, and a run a schedule started names that schedule. It also says who gets a
// sous tell that names no member.

import type { HelperMember } from "@sous-run/view";
import { dirname } from "node:path";
import { alive, readMembers, readMessages, readRecord, readThread, runPaths, type Message, type Refused, type RunPaths, type RunRecord, type ThreadItem } from "./store.js";
import { byStarter } from "./words.js";
import { PERSON, SETUP } from "./workflow.js";

/** A run's status, or interrupted when the record says running and its worker is gone. */
export type Shown = RunRecord["status"] | "interrupted";

export function shownStatus(record: RunRecord): Shown {
  if (record.status !== "running" || record.pid === undefined) return record.status;
  return alive(record.pid) ? "running" : "interrupted";
}

/** The text on one line, cut to `width` characters with ... at the end. */
export const oneLine = (text: string, width = 90) => {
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

/**
 * Who sent a message: its from, or for a message from the person that a member's sous tell wrote,
 * that member. A helper's brief, which sous stores as from the person, is from the member that
 * started the helper, as the page heads it. parent is the run's parent.
 */
function senderOf(item: Message, parent: RunRecord["parent"]): string {
  if (item.from !== PERSON) return item.from;
  if (!item.by) return item.brief && parent ? parent.member : item.from;
  return byStarter(item.by, parent) ? item.by.member : `${item.by.member} of run ${item.by.run}`;
}

/** One line of the short thread. parent is the run's parent, which names the member whose sous tell wrote a message. */
export function threadLine(item: ThreadItem, parent?: RunRecord["parent"]): string {
  if ("note" in item) return `   sous: ${oneLine(item.note)}`;
  if ("nobody" in item) return `   ${item.from} -> ${PERSON}, ${answerer(item)}: ${oneLine(item.nobody)}`;
  if (!isMessage(item)) return `   ${item.from} -> ${item.to}: the command \`${oneLine(item.command.run, 50)}\` failed with exit code ${item.command.code}`;
  const how = [item.command ? "the command passed" : "", item.steered ? "delivered mid-turn" : "", item.approval ? "for approval" : ""].filter(Boolean);
  return `#${item.seq} ${senderOf(item, parent)} -> ${item.to}${how.length ? ` (${how.join(", ")})` : ""}: ${oneLine(item.text)}`;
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
 * runs still runs while a member waits for the person. A run that is done asks nothing. record is
 * the run's, as the caller read it.
 */
export function openQuestions(run: RunPaths, record = readRecord(run)): Message[] {
  return record?.status === "done" ? [] : unanswered(run);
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

/**
 * The run that started this one, when its record is still there. Such a run's member takes the
 * run's questions, and gets a message when it is stopped alone. A run with no starter here is a top
 * run.
 */
export function starterRun(run: RunPaths, record = readRecord(run)): RunPaths | undefined {
  const starter = record?.parent && runPaths({ runs: dirname(run.dir) }, record.parent.run);
  return starter && readRecord(starter) ? starter : undefined;
}

/**
 * The run's open questions in the thread's order, then split by who answers them. In a run whose
 * starter takes its questions, only an approval waits for the person, and each other question went
 * to the member that started the run. In any other run, each waits for the person. started says
 * the run has such a starter.
 */
export function questionsOf(run: RunPaths, record = readRecord(run)): { open: Message[]; person: Message[]; starter: Message[]; started: boolean } {
  const open = openQuestions(run, record);
  if (!starterRun(run, record)) return { open, person: open, starter: [], started: false };
  return { open, person: open.filter((m) => m.approval), starter: open.filter((m) => !m.approval), started: true };
}

/** The questions that wait for the person, as questionsOf splits them. */
export const personQuestions = (run: RunPaths, record = readRecord(run)): Message[] => questionsOf(run, record).person;

/** The question a helper asked the member that started it, still open: the last of those questionsOf gives the starter. */
export const starterQuestion = (run: RunPaths, record = readRecord(run)): Message | undefined => questionsOf(run, record).starter.at(-1);

/**
 * The run needs the person: a question or an approval waits for them, or the run waits. A run whose
 * starter takes its questions needs the person only for an approval. A run that is gone needs nothing.
 */
export function needsYou(run: RunPaths, record = readRecord(run)): boolean {
  if (!record) return false;
  const { person, started } = questionsOf(run, record);
  return person.length > 0 || (!started && shownStatus(record) === "waiting");
}

/** Who a question waits for: the person, or with toStarter the member that started the run. */
function asked(open: Message, record: RunRecord, toStarter: boolean): string {
  if (open.approval) return `${open.from} waits for your approval: ${open.text}`;
  return toStarter ? `${open.from} asked ${record.parent!.member}: ${open.text}` : `${open.from} waits for you: ${open.text}`;
}

/** What `sous status --json` prints for a run. */
export function statusJson(run: RunPaths, record = readRecord(run)!): Record<string, unknown> {
  const questions = openQuestions(run, record);
  const asks = (open: Message | undefined) => (open ? { question: open.text, ...(open.approval ? { approval: true } : {}) } : {});
  const members = Object.fromEntries(
    Object.entries(readMembers(run)).map(([name, state]) => [name, { sessionId: state.sessionId, running: state.running === true, turns: state.turns ?? 0, ...asks(questions.find((m) => m.from === name)) }]),
  );
  return { ...record, status: shownStatus(record), ...asks(questions.at(-1)), members, thread: readThread(run) };
}

/** What `sous status <run>` prints. */
export function statusText(run: RunPaths, record = readRecord(run)!): string {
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
  lines.push("", ...readThread(run).map((item) => threadLine(item, record.parent)));
  const { open, starter } = questionsOf(run, record);
  const questions = open.map((one) => asked(one, record, starter.includes(one)));
  if (status === "done") lines.push("", `result: ${record.result ?? ""}`);
  if (questions.length) lines.push("", ...questions);
  else if (status === "waiting") lines.push("", "waits for you");
  if (status === "failed" || status === "stopped") lines.push("", `${status}: ${record.reason ?? ""}`);
  if (status === "interrupted") lines.push("", "interrupted: the worker ended without writing how the run ended. Its worker.log may say why.");
  return lines.join("\n");
}

/** What a run's line in `sous status` says, uncut: its open question, the usage limit it waits for, its result, its reason, or its task. */
export function saidOf(run: RunPaths, record = readRecord(run)!): string {
  const status = shownStatus(record);
  const open = openQuestions(run, record).at(-1);
  if (open) return open.approval ? `for approval: ${open.text}` : open.text;
  if (status === "running" && record.limit) return `waiting for the usage limit until ${record.limit.until}`;
  return (status === "done" ? record.result : status === "failed" || status === "stopped" ? record.reason : record.brief) ?? "";
}

/** A line of the run in `sous status`: indented by its depth, its id, its status, then `text`. */
export const lineOf = (record: RunRecord, depth: number, text: string) => `${"  ".repeat(depth)}${record.id}  ${shownStatus(record).padEnd(11)}  ${text}`;

/** One line of `sous status` for a run, from its record as the caller read it. A helper's line is indented by its depth, with its name before what it says. */
export function listLine(run: RunPaths, record: RunRecord, depth = 0, name?: string): string {
  return lineOf(record, depth, oneLine(`${name !== undefined ? `${name}: ` : ""}${saidOf(run, record)}`, 70));
}

/** What the run is: a workflow, one member that uses an agent file, or a plain session. members are helperMembers'. */
export function runKind(record: RunRecord, members: Array<{ name: string }>): "workflow" | "agent" | "session" {
  if (record.workflow) return "workflow";
  return members.length === 1 && record.agents[members[0]!.name]?.file !== undefined ? "agent" : "session";
}

/** The members a helper's starter chose, in team order: each but setup and the overseer, with its memberSettings. */
export function helperMembers(record: RunRecord): HelperMember[] {
  const added = (name: string) => (record.setup && name === SETUP) || name === record.overseer;
  return Object.keys(record.team.members)
    .filter((name) => !added(name))
    .map((name) => ({ name, ...memberSettings(record, name) }));
}

/** The program a member of the run runs on, and its model and effort when set: the member's over its agent's. */
export function memberSettings(record: RunRecord, name: string): Omit<HelperMember, "name"> {
  const member = record.team.members[name]!;
  const agent = record.agents[name];
  const model = member.model ?? agent?.model;
  const effort = member.effort ?? agent?.effort;
  return { harness: agent?.program ?? member.harness ?? "claude", ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

/** The thread in full, for `sous log`, from the item at `from`. */
export function logEntries(run: RunPaths, from = 0): { text: string; count: number } {
  const items = readThread(run);
  const parent = readRecord(run)?.parent;
  const text = items
    .slice(from)
    .map((item) => {
      if ("note" in item) return `-- sous  ${item.at}\n${item.note}\n`;
      if ("nobody" in item) return `-- ${item.from} -> ${PERSON}, ${answerer(item)}  ${item.at}\n${item.nobody}\n`;
      if (!isMessage(item)) return `-- ${item.from} -> ${item.to}: the command \`${item.command.run}\` failed with exit code ${item.command.code}\n${item.command.output}\n`;
      const command = item.command ? `\n\n[the command \`${item.command.run}\` passed]\n${item.command.output}` : "";
      const how = item.steered ? "  (delivered mid-turn)" : item.approval ? "  (for approval)" : "";
      return `-- #${item.seq} ${senderOf(item, parent)} -> ${item.to}  ${item.at}${how}\n${item.text}${command}\n`;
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
