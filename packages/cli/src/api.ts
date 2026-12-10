// The JSON the page reads, made from the run files at each read: Home for GET /api/home and Run for
// GET /api/runs/<id>. The types are the view package's contract, section 1 of
// docs/features/view/DESIGN.md.
//
// A member's avatar is the one run.json stored when the run started, else, for a run from before
// avatar lines, the pick from the agent's name.
//
// Some fields wait for later backend work and have a fixed value until then.
//
// A send from the person to several members is one entry, with each line's seq and each member.

import type { Check, HelperMember, HelperRow, Home, Join, MemberAvatar, MemberView, MemberWord, MessageEntry, Need, Project, RouteView, Run, RunRow, RunStatus, RunWorkflow, ScheduleRow, Size, TeamGraph, ThreadEntry } from "@sous-run/view";
import { basename } from "node:path";
import { pickAvatar } from "./avatar.js";
import { helpersOf, helperTree, topRuns } from "./helpers.js";
import { userHome, VERSION, type HomePaths } from "./home.js";
import { plain } from "./markdown.js";
import { hasCommit, isFolder, topOf } from "./place.js";
import { scheduledProjects, scheduleRows, type Row } from "./schedules.js";
import { joinRefusal, needsYou, openQuestions, shownStatus, type Shown } from "./show.js";
import {
  alive,
  readMembers,
  readMessages,
  readRecord,
  readThread,
  readTranscript,
  runPaths,
  sharedBranch,
  type CommandResult,
  type Helper,
  type MemberState,
  type Message,
  type RunPaths,
  type RunRecord,
  type TranscriptLine,
} from "./store.js";
import { DONE, madeForRun, OVERSEER, PERSON, SETUP } from "./workflow.js";
import { setupPrompt } from "./words.js";

/** A run id the API reads. Anything else, such as a path, is no run. */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** How much of a transcript's end tells what a member does now and what it said last. */
const TAIL = 64 * 1024;

// Text.

/** The text on one line, cut to `width` characters. */
function flat(text: string, width: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width - 3)}...` : line;
}

/** What a member wrote, on one line of at most `width` characters, its Markdown marks out. */
const gist = (text: string, width: number) => flat(plain(text), width);

/**
 * A run's name. A workflow run is its workflow's name and the value of the first input sous recorded
 * for the run, such as "implement-ticket TK-142", or the name alone when that value is empty or the
 * run recorded no input. sous records an input the run got or one with a default, so an optional
 * input with no default that the run did not get is left out, and the next one names the run. Any
 * other run is the first line of its brief, cut after its first sentence, without one trailing
 * period. The sentence ends at the first ".", "?" or "!" that a space follows and whose word before
 * it, the text since the last space, has a letter and no "." of its own, so "1.", "e.g.", "i.e."
 * and "Wait..." end none.
 */
function titleOf(record: RunRecord): string {
  if (record.workflow) {
    const first = Object.values(record.inputs ?? {})[0]?.trim();
    return flat(first ? `${record.workflow.name} ${first}` : record.workflow.name, 80);
  }
  const line = record.brief.split("\n").find((one) => one.trim())?.trim();
  if (line === undefined) return record.id;
  let sentence = line;
  for (const { index } of line.matchAll(/[.?!](?= )/g)) {
    const word = line.slice(line.lastIndexOf(" ", index) + 1, index);
    if (/\p{L}/u.test(word) && !word.includes(".")) {
      sentence = line.slice(0, index + 1);
      break;
    }
  }
  return flat(sentence.replace(/\.$/, ""), 80);
}

/** What a run's row says after its name: the question it asks, its result, why it stopped, or its brief. */
function rowWhat(run: RunPaths, record: RunRecord, status: Shown): string {
  const open = openQuestions(run).at(-1);
  if (open) return `${open.from} ${open.approval ? "waits for your approval" : "asks"}: ${gist(open.text, 160)}`;
  if (status === "done") return gist(record.result ?? "", 160);
  if (status === "failed" || status === "stopped") return gist(record.reason ?? "", 160);
  if (status === "interrupted") return "Its worker ended without saying how the run ended.";
  if (record.limit) return `${record.limit.member} waits for the usage limit until ${record.limit.until}`;
  return gist(record.brief, 160);
}

/** The group a run and its helpers go in: needs the person, runs, or finished. */
function groupOf(run: RunPaths): "needs" | "running" | "finished" {
  const tree = (one: RunPaths): RunPaths[] => [one, ...helpersOf(one).flatMap(({ run: child }) => tree(child))];
  if (tree(run).some(needsYou)) return "needs";
  return shownStatus(readRecord(run)!) === "running" ? "running" : "finished";
}

/** What a tool call does, in a few words: the tool's name and the input that says the most. */
function toolSummary(line: TranscriptLine): { tool: string; what: string } {
  const tool = (line.toolName ?? "tool").replace(/^mcp__[^_]+__/, "");
  let input: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(line.text) as unknown;
    if (parsed && typeof parsed === "object") input = parsed as Record<string, unknown>;
  } catch {
    return { tool, what: flat(line.text, 120) };
  }
  // A handoff says to whom and what, and a start names the helper and its task.
  const pair = (a: string, b: string) => (typeof input[a] === "string" && typeof input[b] === "string" ? `${input[a]}: ${input[b]}` : undefined);
  const said = pair("to", "message") ?? pair("name", "prompt") ?? input.message;
  if (typeof said === "string") return { tool, what: gist(said, 120) };
  for (const key of ["command", "file_path", "pattern", "path", "url", "query", "description", "to", "name", "prompt"]) {
    if (typeof input[key] === "string") return { tool, what: flat(input[key], 120) };
  }
  return { tool, what: "" };
}

/**
 * The verb of E's now line for the common tools, before the input that says the most. Bash is also
 * the name Codex's shell commands carry (harnesses codex/protocol.ts). Any other tool reads
 * "using <tool>: <input>".
 */
const DOING: Record<string, string> = {
  Read: "reading",
  Write: "writing",
  Edit: "editing",
  MultiEdit: "editing",
  Bash: "running",
  Grep: "searching",
  Glob: "searching",
  WebFetch: "fetching",
  WebSearch: "searching the web for",
};

/** What a member whose turn runs does now, as E's "<member> is <now>": its latest tool call or text in this turn. */
function liveLine(run: RunPaths, name: string, state: MemberState): string {
  const latest = readTranscript(run, name, TAIL)
    .filter((line) => line.turn === state.turn && line.role !== "user" && (line.kind === "toolCall" || line.kind === "text") && line.text.trim())
    .at(-1);
  if (latest?.kind === "toolCall") {
    const { tool, what } = toolSummary(latest);
    const verb = Object.hasOwn(DOING, tool) ? DOING[tool] : undefined;
    if (verb && what) return `${verb} ${what}`;
    return what ? `using ${tool}: ${what}` : `using ${tool}`;
  }
  if (latest) return `writing: ${gist(latest.text, 160)}`;
  return "starting its turn";
}

/** The now line of each member at work and each that waits for its helpers, while the run runs. A member the person holds has none. */
function liveLines(run: RunPaths, status: Shown, states: Record<string, MemberState>): Map<string, string> {
  const lines = new Map<string, string>();
  if (status !== "running") return lines;
  for (const [name, state] of Object.entries(states)) {
    if (state.hold && alive(state.hold.pid)) continue;
    if (state.running) lines.set(name, liveLine(run, name, state));
    else if (state.waits) lines.set(name, "waiting for its helpers");
  }
  return lines;
}

/** The questions to the person, oldest first, each as a need. next is the run command of the asker's route to done. */
function asks(run: RunPaths, record: RunRecord): Need[] {
  return openQuestions(run).map((open) => {
    const next = record.team.members[open.from]?.to[DONE]?.run;
    return { member: open.from, kind: open.approval ? "approval" : "question", seq: open.seq, text: open.text, at: open.at, ...(next !== undefined ? { next } : {}) };
  });
}

/** The members that hold the work: those at work, and the person while a member waits for an answer. Else those whose work goes on next. */
function litOf(run: RunPaths, record: RunRecord, status: Shown): Set<string> {
  if (status === "done") return new Set();
  const members = readMembers(run);
  const lit = new Set(status === "running" ? Object.keys(members).filter((name) => members[name]!.running) : []);
  if (openQuestions(run).length) lit.add(PERSON);
  if (lit.size) return lit;
  const unread = new Set(readMessages(run).filter((m) => !m.read).map((m) => m.to));
  return new Set(Object.keys(record.team.members).filter((name) => members[name]?.goOn || members[name]?.waits || unread.has(name)));
}

/** How many turns a member has had, the one that runs now counted. */
const turnCount = (state: MemberState | undefined): number => Math.max(state?.turn ?? 0, state?.turns ?? 0);

/** The member's last text in its transcript. */
function lastSaid(run: RunPaths, name: string): string | undefined {
  const line = readTranscript(run, name, TAIL)
    .filter((one) => one.role === "assistant" && one.kind === "text" && one.text.trim())
    .at(-1);
  return line?.text.trim();
}

// Members.

/** What a run knows of its members at one read, so each member's word reads the files once. */
interface Facts {
  run: RunPaths;
  record: RunRecord;
  status: Shown;
  states: Record<string, MemberState>;
  /** The members with a question to the person open. */
  asking: Set<string>;
  now: Map<string, string>;
  /** The member that took the run's last turn, read only for a run that failed or stopped. */
  lastTurn: () => string | undefined;
}

function factsOf(run: RunPaths, record: RunRecord): Facts {
  const status = shownStatus(record);
  const states = readMembers(run);
  let last: { name?: string } | undefined;
  return {
    run,
    record,
    status,
    states,
    asking: new Set(openQuestions(run).map((open) => open.from)),
    now: liveLines(run, status, states),
    lastTurn: () => (last ??= { name: lastTurnOf(run, record, states) }).name,
  };
}

/** The member whose transcript ends last, else one whose work was cut or still runs. */
function lastTurnOf(run: RunPaths, record: RunRecord, states: Record<string, MemberState>): string | undefined {
  let found: { name: string; at: number } | undefined;
  for (const name of Object.keys(record.team.members)) {
    const at = readTranscript(run, name, TAIL).at(-1)?.at;
    if (at !== undefined && (found === undefined || at > found.at)) found = { name, at };
  }
  return found?.name ?? Object.keys(record.team.members).find((name) => states[name]?.goOn || states[name]?.running);
}

/** The run ended: done, failed, stopped or interrupted. */
const ended = (status: Shown) => status !== "running" && status !== "waiting";

/** E's eight member states, the first that fits (DESIGN section 1, Member states). */
function memberWord(name: string, facts: Facts): MemberWord {
  const state = facts.states[name];
  const { status } = facts;
  if (state?.hold && alive(state.hold.pid)) return "joined";
  if (facts.asking.has(name)) return "asking";
  if (!ended(status) && (state?.running || state?.waits)) return "working";
  if ((status === "failed" || status === "stopped" || status === "interrupted") && facts.lastTurn() === name) return status === "failed" ? "failed" : "stopped";
  if (turnCount(state) === 0) return "not started";
  if (ended(status) || (facts.record.setup && name === SETUP)) return "done";
  return "idle";
}

/** The members in team order, setup first. */
function memberOrder(record: Pick<RunRecord, "team" | "workflow">): string[] {
  const names = Object.keys(record.team.members);
  return names.includes(SETUP) ? [SETUP, ...names.filter((name) => name !== SETUP)] : names;
}

/** E's holder: the joined member, else the first working or asking one. */
function holderOf(facts: Facts, words: Map<string, MemberWord>): RunRow["holder"] {
  const names = memberOrder(facts.record);
  const member = names.find((name) => words.get(name) === "joined") ?? names.find((name) => words.get(name) === "working" || words.get(name) === "asking");
  return member === undefined ? undefined : { member, state: words.get(member)!, now: facts.now.get(member) };
}

/** A member's Join, with why it cannot start when joinRefusal refuses. */
const joinOf = (run: RunPaths, record: RunRecord, member: string): Join => ({ run: record.id, member, ...joinRefusal(run, record, member), command: `sous join ${record.id} ${member}` });

const agentOf = (record: RunRecord, name: string) => record.team.members[name]?.agent ?? name;

/** A member's avatar: the one its agent file gave when the run started, else the pick from its agent's name. */
const avatarOf = (record: RunRecord, name: string) => record.agents[name]?.avatar ?? pickAvatar(agentOf(record, name));

function memberView(facts: Facts, name: string, word: MemberWord, lit: Set<string>): MemberView {
  const { run, record } = facts;
  const member = record.team.members[name]!;
  const resolved = record.agents[name];
  const state = facts.states[name] ?? {};
  const agent = agentOf(record, name);
  return {
    name,
    agent,
    agentFile: resolved?.file !== undefined,
    program: resolved?.program ?? "claude",
    model: member.model ?? resolved?.model,
    effort: member.effort ?? resolved?.effort,
    fresh: member.fresh,
    avatar: avatarOf(record, name),
    state: word,
    lit: lit.has(name),
    now: facts.now.get(name),
    last: lastSaid(run, name),
    turns: turnCount(state),
    session: state.sessionId,
    branch: state.branch ?? record.branch,
    folder: state.folder ?? record.folder,
    setup: Boolean(record.setup) && name === SETUP,
    join: joinOf(run, record, name),
  };
}

// The thread.

const APPROVED = "Approved.";

/** The note of an approval's text, empty for `Approved.` alone, or undefined when the text is no approval. */
function approvedNote(text: string): string | undefined {
  if (text === APPROVED) return "";
  return text.startsWith(`${APPROVED}\n\n`) ? text.slice(APPROVED.length + 2) : undefined;
}

/**
 * E's kind of a message (DESIGN section 1, Thread kinds). `open` holds each member's open question
 * to the person, true for an approval: a message to the person opens one, and the person's message
 * to that member closes it. Call it on the messages in seq order.
 */
function kindOf(message: Message, record: RunRecord, open: Map<string, boolean>): MessageEntry["kind"] {
  if (message.brief) return "brief";
  if (message.to === PERSON) {
    open.set(message.from, Boolean(message.approval));
    return message.approval ? "approval" : "question";
  }
  if (message.to === DONE) return "result";
  if (record.setup && message.from === SETUP) return "setup";
  if (message.from === PERSON) {
    const approval = open.get(message.to);
    open.delete(message.to);
    if (approval === undefined) return "message";
    return approval && approvedNote(message.text) !== undefined ? "approved" : "answer";
  }
  return "message";
}

const checkOf = (command: CommandResult): Check => ({ command: command.run, code: command.code, output: command.output, ms: command.ms });

/** A group of two or more lines that reaches every member but setup, drawn as one everyone chip. */
const toEveryone = (entry: MessageEntry, record: RunRecord) =>
  entry.seqs.length > 1 && Object.keys(record.team.members).every((name) => name === SETUP || entry.to.includes(name));

/**
 * The thread as the page draws it, with each helper's start at its run's start time. A line whose
 * group is a seq joins that line's entry, which keeps the first line's kind and text (B3). A run
 * with setup leaves out the setup prompt sous wrote to setup as from the person, so the count and
 * the route stats leave it out too. A later message the person sends to setup shows.
 */
function threadOf(home: HomePaths, run: RunPaths, record: RunRecord): ThreadEntry[] {
  const open = new Map<string, boolean>();
  const heads = new Map<number, MessageEntry>();
  const prompt = record.setup ? setupPrompt(record.team.start) : undefined;
  const entries = readThread(run).flatMap((item): ThreadEntry[] => {
    if ("note" in item) return [{ kind: "note", text: item.note, at: item.at }];
    if ("nobody" in item) return [{ kind: "refused", from: item.from, nobody: item.nobody, ...(item.starter ? { starter: item.starter } : {}), at: item.at }];
    if (!("seq" in item)) return [{ kind: "failed", from: item.from, to: item.to, check: checkOf(item.command), at: item.at }];
    // Each message from the person to setup whose text is the setup prompt is sous's own, so the thread leaves it out.
    if (item.from === PERSON && item.to === SETUP && item.text === prompt) return [];
    const kind = kindOf(item, record, open);
    const head = item.group === undefined ? undefined : heads.get(item.group);
    if (head) {
      head.seqs.push(item.seq);
      head.to.push(item.to);
      head.read &&= item.read;
      head.everyone = toEveryone(head, record);
      return [];
    }
    const entry: MessageEntry = {
      kind,
      seq: item.seq,
      seqs: [item.seq],
      from: item.from,
      to: [item.to],
      text: kind === "approved" ? approvedNote(item.text)! : item.text,
      at: item.at,
      steered: Boolean(item.steered),
      read: item.read,
      everyone: false,
      check: item.command && checkOf(item.command),
      ...(item.by ? { by: item.by } : {}),
    };
    heads.set(item.seq, entry);
    return [entry];
  });
  for (const { run: child, helper } of helpersOf(run)) {
    const at = readRecord(child)!.createdAt;
    const index = entries.findIndex((entry) => entry.at > at);
    entries.splice(index === -1 ? entries.length : index, 0, { kind: "helper", helper: helperRow(home, child, helper, 1), at });
  }
  return entries;
}

// The team graph.

/** The kinds of entry that take a route, as E's routeStats counts them, with setup's handoff. */
const TAKES_ROUTE = new Set(["message", "question", "approval", "result", "setup"]);

interface RouteStats {
  taken: number;
  failed: number;
  /** The route's newest entry is a failed check. */
  failLast: boolean;
}

/** E's routeStats: for each route of a member, how often it was taken and how often its check failed, and the route of the newest entry that took one. */
function routeStats(thread: ThreadEntry[], record: Pick<RunRecord, "team" | "workflow">): { stats: Map<string, RouteStats>; last?: string } {
  const members = record.team.members;
  const known = (to: string) => Object.hasOwn(members, to) || to === DONE || to === PERSON;
  const stats = new Map<string, RouteStats>();
  const of = (from: string, to: string) => {
    const key = `${from}>${to}`;
    if (!stats.has(key)) stats.set(key, { taken: 0, failed: 0, failLast: false });
    return { key, stat: stats.get(key)! };
  };
  let last: string | undefined;
  for (const entry of thread) {
    if (entry.kind === "note" || entry.kind === "refused" || entry.kind === "helper" || !Object.hasOwn(members, entry.from)) continue;
    if (entry.kind === "failed") {
      if (!known(entry.to)) continue;
      const { stat } = of(entry.from, entry.to);
      stat.failed += 1;
      stat.failLast = true;
      continue;
    }
    if (!TAKES_ROUTE.has(entry.kind)) continue;
    for (const to of entry.to.filter(known)) {
      const { key, stat } = of(entry.from, to);
      stat.taken += 1;
      stat.failLast = false;
      last = key;
    }
  }
  return { stats, last };
}

/** A run's size: a workflow, a session of one member besides setup and the overseer, or a team. */
function sizeOf(record: Pick<RunRecord, "team" | "workflow">): Size {
  if (record.workflow) return "workflow";
  return Object.keys(record.team.members).filter((name) => name !== SETUP && name !== OVERSEER).length === 1 ? "session" : "team";
}

/**
 * The team as a graph (decision 8). A session has none. A workflow draws every route, and a team
 * run its next routes and each route taken or failed.
 */
export function graphOf(record: Pick<RunRecord, "team" | "workflow">, thread: ThreadEntry[]): TeamGraph | undefined {
  const size = sizeOf(record);
  if (size === "session") return undefined;
  const { stats, last } = routeStats(thread, record);
  const members = memberOrder(record);
  const routes: RouteView[] = members.flatMap((from) =>
    Object.entries(record.team.members[from]!.to).map(([to, route]) => {
      const stat = stats.get(`${from}>${to}`) ?? { taken: 0, failed: 0, failLast: false };
      const next = record.team.members[from]!.next === to;
      return { from, to, run: route.run, approval: Boolean(route.approval), next, taken: stat.taken, failed: stat.failed, last: last === `${from}>${to}`, failLast: stat.failLast };
    }),
  );
  const asked = new Set(routes.filter((route) => route.to === PERSON && route.approval).map((route) => route.from));
  for (const entry of thread) if ((entry.kind === "question" || entry.kind === "approval") && Object.hasOwn(record.team.members, entry.from)) asked.add(entry.from);
  return {
    start: record.team.start,
    members,
    routes: size === "workflow" ? routes : routes.filter((route) => route.next || route.taken > 0 || route.failed > 0),
    asked: members.filter((name) => asked.has(name)),
  };
}

// Projects.

/** The repository top of each folder asked so far. The page asks each second, and a folder rarely moves. */
const tops = new Map<string, string | undefined>();

/** A project: the folder, named by its repository's top folder, or by itself outside git. */
export function projectOf(dir: string): Project {
  if (!tops.has(dir)) tops.set(dir, topOf(dir));
  return { name: basename(tops.get(dir) ?? dir), dir };
}

/**
 * The serve folder first, then each other folder that still exists and that a top run started in
 * or that has an entry in schedule-state.json, by name (decision 71). Home's projects, the
 * catalog's places and a post's known projects are this one list. A schedule-state.json that
 * cannot be read adds none, and never throws.
 */
export function knownProjects(home: HomePaths, here: Project, records: RunRecord[]): Project[] {
  const dirs = [...new Set([...records.map((record) => record.projectDir), ...scheduledProjects(home)])].filter((dir) => dir !== here.dir && isFolder(dir));
  return [here, ...dirs.map(projectOf).sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir))];
}

/** How long a project's hasCommit answer stands. The page reads Home each second, and each answer runs git. */
const COMMIT_MS = 10_000;
const commits = new Map<string, { at: number; has: boolean }>();

/** Home's project: folderOnly when the project has no git commit, so a run there works in the folder (makePlace). */
function homeProject(project: Project): Home["projects"][number] {
  const at = Date.now();
  let known = commits.get(project.dir);
  if (!known || at - known.at >= COMMIT_MS) {
    known = { at, has: hasCommit(project.dir) };
    commits.set(project.dir, known);
  }
  return known.has ? project : { ...project, folderOnly: true };
}

// Rows and runs.

/** The run's workflow, marked made when its file is in neither folder sous reads a workflow from by name. */
function workflowOf(home: HomePaths, record: RunRecord): RunWorkflow | undefined {
  const { workflow } = record;
  if (!workflow) return undefined;
  return { name: workflow.name, file: workflow.file, ...(madeForRun(workflow.file, record.projectDir, home.workflows) ? { made: true as const } : {}) };
}

/** The members a helper's starter chose, in team order: each but setup and the overseer, with its program, and its model and effort, the member's over its agent's. */
function helperMembers(record: RunRecord): HelperMember[] {
  const added = (name: string) => (record.setup && name === SETUP) || name === record.overseer;
  return Object.keys(record.team.members)
    .filter((name) => !added(name))
    .map((name) => {
      const member = record.team.members[name]!;
      const agent = record.agents[name];
      const model = member.model ?? agent?.model;
      const effort = member.effort ?? agent?.effort;
      return { name, harness: agent?.program ?? member.harness ?? "claude", ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
    });
}

function helperRow(home: HomePaths, child: RunPaths, helper: Helper, depth: number): HelperRow {
  const record = readRecord(child)!;
  const start = record.team.start;
  const hold = readMembers(child)[start]?.hold;
  const members = helperMembers(record);
  const workflow = workflowOf(home, record);
  const why = record.parent?.why;
  const shared = record.branch === undefined ? sharedBranch(home, record) : undefined;
  // A question that is no approval goes to the member that started the helper, so the card says so.
  const asks = openQuestions(child)
    .filter((open) => !open.approval)
    .at(-1)?.text;
  return {
    id: helper.id,
    name: helper.name,
    member: helper.member,
    status: shownStatus(record),
    needsYou: needsYou(child),
    depth,
    task: record.brief,
    result: record.result,
    last: lastSaid(child, start),
    joined: hold !== undefined && alive(hold.pid),
    join: joinOf(child, record, start),
    ...(asks === undefined ? {} : { asks }),
    ...(why === undefined ? {} : { why }),
    kind: workflow ? "workflow" : members.length === 1 && record.agents[members[0]!.name]?.file !== undefined ? "agent" : "session",
    ...(workflow ? { workflow } : {}),
    members,
    place: record.place,
    folder: record.folder,
    ...(record.branch === undefined ? {} : { branch: record.branch }),
    ...(shared === undefined ? {} : { branch: shared, sharedBranch: true as const }),
  };
}

function rowOf(home: HomePaths, facts: Facts, words: Map<string, MemberWord>): RunRow {
  const { run, record, status } = facts;
  const avatars: MemberAvatar[] = memberOrder(record).map((member) => ({ member, agent: agentOf(record, member), avatar: avatarOf(record, member) }));
  return {
    id: record.id,
    createdAt: record.createdAt,
    endedAt: record.endedAt,
    result: record.result,
    reason: record.reason,
    title: titleOf(record),
    what: rowWhat(run, record, status),
    status,
    size: sizeOf(record),
    project: projectOf(record.projectDir),
    needsYou: groupOf(run) === "needs",
    needs: asks(run, record),
    holder: holderOf(facts, words),
    avatars,
    helpers: helperTree(run).map(({ run: child, helper, depth }) => helperRow(home, child, helper, depth)),
  };
}

const wordsOf = (facts: Facts) => new Map(memberOrder(facts.record).map((name) => [name, memberWord(name, facts)]));

/** A run's row, as GET /api/home lists it. The catalog lists a workflow's runs with it. */
export function runRow(home: HomePaths, run: RunPaths, record: RunRecord): RunRow {
  const facts = factsOf(run, record);
  return rowOf(home, facts, wordsOf(facts));
}

// Schedules.

/**
 * A row of the schedules list as the page reads it, its project named. A last run that is gone or
 * cannot be read is left out, so lastRun.status is a run's status.
 */
export function scheduleRowOf(row: Row): ScheduleRow {
  const { lastRun, ...rest } = row;
  const known = lastRun && lastRun.status !== "gone" && lastRun.status !== "unreadable";
  return { ...rest, project: projectOf(row.project), ...(known ? { lastRun: { id: lastRun.id, status: lastRun.status as RunStatus } } : {}) };
}

/**
 * GET /api/home: the runs no other run started, newest first, the known projects, each marked
 * folderOnly when it has no git commit, and the schedules that are on or held at `now`. `service` says a service file is installed, which
 * serve.ts learns from service.ts. A schedule-state.json that cannot be read gives no schedules
 * and its problem, and never throws.
 */
export function homeOf(home: HomePaths, cwd: string, service = false, now = new Date()): Home {
  const runs = topRuns(home).flatMap((run) => {
    const record = readRecord(run);
    return record ? [{ run, record }] : [];
  });
  const here = projectOf(cwd);
  const schedules = scheduleRows(home, now);
  return {
    version: VERSION,
    userHome: userHome(),
    here,
    projects: knownProjects(
      home,
      here,
      runs.map(({ record }) => record),
    ).map(homeProject),
    runs: runs.map(({ run, record }) => runRow(home, run, record)),
    schedules: schedules.rows.map(scheduleRowOf),
    service,
    ...(schedules.problem === undefined ? {} : { schedulesProblem: schedules.problem }),
  };
}

/** GET /api/runs/<id>, or undefined when there is no such run. */
export function runOf(home: HomePaths, id: string): Run | undefined {
  if (!RUN_ID.test(id)) return undefined;
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) return undefined;
  const facts = factsOf(run, record);
  const words = wordsOf(facts);
  const { status } = facts;
  const thread = threadOf(home, run, record);
  const lit = litOf(run, record, status);
  const tree = [run, ...helperTree(run).map(({ run: child }) => child)];
  return {
    ...rowOf(home, facts, words),
    folder: record.folder,
    place: record.place,
    branch: record.branch,
    brief: record.brief,
    handsOff: Boolean(record.handsOff),
    workflow: workflowOf(home, record),
    inputs: record.inputs,
    limit: record.limit,
    parent: record.parent,
    team: graphOf(record, thread),
    members: memberOrder(record).map((name) => memberView(facts, name, words.get(name)!, lit)),
    thread,
    can: {
      tell: status !== "done" && !readMessages(run).some((message) => message.to === DONE),
      stop: status === "running" || status === "waiting",
      resume: status === "failed" || status === "stopped" || status === "interrupted",
      discard: tree.every((one) => shownStatus(readRecord(one)!) !== "running"),
    },
    ...(record.schedule ? { schedule: record.schedule } : {}),
  };
}
