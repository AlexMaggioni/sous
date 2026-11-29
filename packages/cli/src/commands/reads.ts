// sous list, show, log and wait: the commands that read runs.

import { childRuns, describeAccount, HARNESSES, harnessName, hint, homeStatus, isHarness, limitNotice, listRecords, listRuns, logAfter, readLog, Refusal, runDetail, runQuestions, scopePath, shortRun, sinceWindow, statusLine, type HomeStatus, type RunDetail, type RunRecord } from "@sous-run/engine";
import { str, Usage, type Parsed } from "../args.js";
import { cut, printable, reply, visible, type Next, type Reply } from "../reply.js";
import { age, needRun, runIdArg, waitFor, wholeFlag } from "./common.js";
import type { Ctx } from "./index.js";
import { nextCalls, promptLine, waitNext } from "./next.js";
import { requestLines, SERVICE_DOWN } from "./trigger.js";

type Step = RunDetail["steps"][number];

export function cmdWait(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const timeout = str(args.flags.timeout);
  const seconds = Number(timeout);
  if (timeout !== undefined && !(seconds > 0)) throw new Usage(`--timeout takes a number of seconds above 0, got "${timeout}"`);
  return waitFor(ctx, needRun(ctx.paths, args.positional[0]).runId, ctx.json, timeout === undefined ? undefined : seconds);
}

/** How many runs each list of sous status shows without --all. */
const STATUS_MAX = 20;
const DAY_MS = 24 * 3600_000;

export function cmdStatus(args: Parsed, ctx: Ctx): Reply<object> {
  const since = str(args.flags.since);
  if (since !== undefined && sinceWindow(since) === undefined) throw new Usage(`--since takes a count and a unit, such as 30m, 12h or 3d, got "${since}"`);
  if (args.flags.line) {
    const line = statusLine(ctx.paths, ctx.now(), ctx.reach?.runs);
    return ctx.json ? reply({ line }) : reply({}, { text: line ? [line] : [] });
  }
  const { earlier, ...status } = homeStatus(ctx.paths, ctx.now(), { ...(since === undefined ? {} : { since }), who: ctx.who, ...(ctx.reach ? { runs: ctx.reach.runs } : {}) });
  const notes: string[] = [];
  const shown = <T>(items: T[], what: string): T[] => {
    if (args.flags.all) return items;
    const part = cut(items, STATUS_MAX, "--all", what);
    if (part.note) notes.push(part.note);
    return part.items;
  };
  const data: HomeStatus = {
    needsYou: shown(status.needsYou, "entries that need you"),
    running: shown(status.running, "running runs"),
    waiting: shown(status.waiting, "waiting runs"),
    finished: shown(status.finished, "finished runs"),
    service: status.service,
    ...(status.triggers ? { triggers: status.triggers } : {}),
    ...(status.claims ? { claims: status.claims } : {}),
    ...(status.requests ? { requests: status.requests } : {}),
    ...(status.broken ? { broken: status.broken } : {}),
  };
  if (data.broken) notes.push(`no trigger polls, since the list of triggers does not read: ${data.broken}`);
  if (data.triggers?.length && !data.service.running) notes.push(SERVICE_DOWN);
  if (earlier) notes.push(`${earlier} run${earlier === 1 ? "" : "s"} ended before the last ${since ?? "24h"}. Add --since ${longerWindow(since)} to see them.`);
  if (ctx.json) return reply(data, { notes, next: data.needsYou.flatMap(entryNext) });
  return reply({}, { notes, text: statusText(data, ctx.now()) });
}

/** A --since window longer than `since`: twice as long in days, and at least 2 days. */
function longerWindow(since: string | undefined): string {
  const window = since === undefined ? DAY_MS : sinceWindow(since)!;
  return `${Math.max(2, Math.ceil((2 * window) / DAY_MS))}d`;
}

/** The calls for one needsYou entry: the answer calls of a question, or the show call. */
function entryNext(entry: HomeStatus["needsYou"][number]): Next[] {
  if (!entry.question) return [{ call: entry.call, does: `shows why ${entry.runId} needs you` }];
  const calls: Next[] = [{ call: entry.call, does: `${entry.sendBack ? "approves" : "answers"} "${promptLine(entry.question.prompt)}"` }];
  if (entry.sendBack) calls.push({ call: entry.sendBack, does: "sends the run back with a note" });
  return calls;
}

/** sous status in text, one section a list. */
function statusText(status: HomeStatus, now: Date): string[] {
  const text: string[] = [];
  const section = <T>(title: string, items: T[], lines: (item: T) => string[]) => {
    if (!items.length) return;
    text.push(title);
    for (const item of items) text.push(...lines(item).map((line) => `  ${line}`));
  };
  section("needs you", status.needsYou, (entry) => [`${entry.runId}  ${entry.workflow}  ${entry.question ? `asks: ${promptLine(entry.question.prompt)}` : entry.what}`, `  ${entry.call}`, ...(entry.sendBack ? [`  ${entry.sendBack}`] : [])]);
  section("running", status.running, (run) => [`${run.runId}  ${run.workflow}  ${run.minutes}m  ${run.tokens} tokens${run.steps.length ? `  ${run.steps.join(", ")}` : ""}`]);
  section("waiting", status.waiting, (run) => [`${run.runId}  ${run.workflow}  ${run.what}${run.resumesAt ? `, resumes at ${run.resumesAt}` : ""}`]);
  section("finished", status.finished, (run) => [`${run.runId}  ${run.workflow}  ${run.status}  ${age(run.at, now)} ago${run.branch ? `  branch ${run.branch}` : ""}`]);
  section("triggers that are on", status.triggers ?? [], (trigger) => [`${trigger.id}  ${trigger.workflow}  ${trigger.state}${trigger.why ? `: ${trigger.why}` : ""}`, ...(trigger.call ? [`  ${trigger.call}`] : [])]);
  section("claims that wait", status.claims ?? [], (claim) => [`${claim.key}  ${claim.trigger}  ${claim.held}`]);
  section("an agent asks to turn on", status.requests ?? [], (request) => [`${request.workflow}  ${request.source}`, ...requestLines(request, "  ")]);
  if (!text.length) text.push("nothing needs you, and no run runs or waits.");
  text.push(`service ${status.service.running ? "running" : "not running"}`);
  // Names, reasons and calls come from workflow files and sources an agent may have written.
  return text.map(visible);
}

/** How many runs sous list shows without --all. */
const LIST_MAX = 20;

export function cmdList(args: Parsed, ctx: Ctx): Reply<object> {
  const { paths } = ctx;
  // A step's session lists only the runs in its reach.
  const records = listRecords(paths).filter((record) => !ctx.reach || ctx.reach.runs.includes(record.runId));
  // Only the shown runs' states are read, so the count reads the records alone.
  const shown = args.flags.all ? { items: records } : cut(records, LIST_MAX, "--all", "runs");
  const runs = listRuns(paths, { records: shown.items });
  if (ctx.json) {
    const rows = runs.map(({ record, word, saved }) => ({ runId: record.runId, workflow: record.workflow, status: word, state: saved?.status, pauseReason: saved?.pauseReason, createdAt: record.createdAt, place: record.place, cwd: record.cwd, origin: record.origin }));
    const next: Next[] = shown.note ? [{ call: "sous list --all --json", does: "lists every run" }] : [];
    return reply({ runs: rows }, { notes: shown.note ? [shown.note] : [], next });
  }
  const text: string[] = [];
  const out = (line: string) => text.push(line);
  if (!runs.length) {
    out("no runs yet. sous workflows lists what you can run.");
    return reply({}, { text });
  }
  const width = Math.max(8, ...runs.map((run) => run.record.workflow.length));
  out(`${"RUN".padEnd(16)} ${"WORKFLOW".padEnd(width)} ${"STATUS".padEnd(20)} ${"AGE".padEnd(5)} WHERE`);
  for (const { record, word } of runs) {
    const where = record.place === "worktree" ? (record.branch ?? record.cwd) : record.place === "none" ? "scratch" : record.cwd;
    out(`${record.runId.padEnd(16)} ${record.workflow.padEnd(width)} ${word.padEnd(20)} ${age(record.createdAt, ctx.now()).padEnd(5)} ${where}`);
  }
  const older = records.length - runs.length;
  if (older > 0) out(`(${older} older runs: sous list --all)`);
  const asks = runQuestions(paths).length;
  if (asks) out(`\n${asks} question${asks === 1 ? "" : "s"} waiting: sous inbox`);
  return reply({}, { text });
}

export function cmdShow(args: Parsed, ctx: Ctx): Reply<object> {
  const { paths } = ctx;
  const run = runDetail(paths, runIdArg(args.positional[0]));
  const { record, saved } = run;
  const children = childRunsOf(ctx, record.runId);
  if (ctx.json) {
    const short = shortRun(run, ctx.now());
    const { next, notes } = nextCalls(short, "show", ctx.who);
    const listed = children.length ? { childRuns: children } : {};
    if (args.flags.full) return reply({ ...short, questions: run.questions, record, state: run.engineState, ...listed }, { next, notes });
    const earlier = short.steps.length - SHOW_STEPS;
    if (earlier > 0) notes.unshift(`${earlier} earlier step${earlier === 1 ? "" : "s"} not shown. This shows the last ${SHOW_STEPS}. Add --full to see them all.`);
    return reply({ ...short, steps: short.steps.slice(-SHOW_STEPS), ...listed }, { notes, next });
  }
  const text: string[] = [];
  const out = (line: string) => text.push(line);
  out(`${record.workflow}  ${record.runId}`);
  out(`status    ${run.word}${saved?.resetHint ? ` (${saved.resetHint})` : ""}`);
  if (saved?.reason && saved.status !== "completed" && saved.reason !== saved.pauseReason) out(`reason    ${saved.reason}`);
  // A worktree's folder goes when the run ends, and its branch stays.
  const folder = record.worktree && !shortRun(run, ctx.now()).worktree ? "" : `  ${record.cwd}`;
  out(`place     ${record.place}${folder}${record.branch ? `  (branch ${record.branch})` : ""}`);
  out(`started   ${record.createdAt}  by ${record.origin}${record.schedule ? ` (${record.schedule})` : ""}${record.rerunOf ? `, rerun of ${record.rerunOf}` : ""}${record.reuseFrom ? `, reusing its unchanged steps` : ""}${record.startedByRun ? `, from run ${record.startedByRun}` : ""}`);
  if (record.event) out(`item      ${record.event.key}${record.event.url ? `  ${record.event.url}` : ""}${record.event.trigger ? `  (trigger ${record.event.trigger})` : ""}`);
  if (Object.keys(record.args).length) out(`inputs    ${JSON.stringify(record.args)}`);
  if (record.overrides) out(`changes   ${JSON.stringify(record.overrides)}`);
  for (const [program, used] of Object.entries(record.programs ?? {})) {
    const name = isHarness(program) ? harnessName(program) : program;
    out(`program   ${name} ${used.version ?? "(version unknown)"}  ${used.path}`);
  }
  for (const program of HARNESSES) {
    if (record.accounts?.[program]) out(`account   ${harnessName(program)}: ${describeAccount(program, record.accounts[program])}`);
  }
  if (record.limit && run.pause?.reason === "usage_limit") out(`limit     ${limitNotice(paths, record, run.pause.resetAt)}`);
  if (run.tokens !== undefined) out(`tokens    ${run.tokens}${run.durationMs ? `  in ${Math.round(run.durationMs / 1000)}s` : ""}`);
  if (run.steps.length) {
    out("steps");
    printSteps(out, record, run.steps, saved?.status !== "running" && saved?.status !== "pending");
  }
  for (const child of children) out(`child run ${child.runId}  ${child.workflow}  ${child.word}${child.startedBySession ? `  started by ${child.startedBySession.label}` : ""}`);
  for (const question of run.questions) out(`asks      ${question.id}: ${question.prompt}\n          ${hint(question)}`);
  if (run.result !== undefined) {
    out("result");
    out(typeof run.result === "string" ? run.result : JSON.stringify(run.result, null, 2));
  }
  return reply({}, { text });
}

/** The runs that steps of the run started with `sous run`, oldest first, each with its status and
 *  the session that started it when its record names one. */
function childRunsOf(ctx: Ctx, runId: string) {
  return listRuns(ctx.paths, { records: childRuns(ctx.paths, runId) }).map(({ record, status, word }) => ({
    runId: record.runId,
    workflow: record.workflow,
    status,
    word,
    ...(record.startedBySession ? { startedBySession: record.startedBySession } : {}),
  }));
}

/** How many steps the short sous show --json gives. */
const SHOW_STEPS = 30;

/** The steps in the order they started. A nested workflow's steps go together under it, indented. */
function printSteps(out: (line: string) => void, record: RunRecord, agents: readonly Step[], ended: boolean): void {
  const scopeOf = (agent: Step) => (typeof agent.scope === "string" ? agent.scope : record.runId);
  const line = (agent: Step, indent: string) => {
    // A step the run left running when it ended never finished.
    const status = ended && agent.status === "running" ? "stopped" : agent.status;
    const mark = status === "done" ? "done " : status === "error" ? "error" : status.padEnd(5);
    const seconds = agent.startedAt && agent.endedAt ? Math.round((Date.parse(agent.endedAt) - Date.parse(agent.startedAt)) / 1000) : undefined;
    const cost = [seconds !== undefined ? `${seconds}s` : "", agent.tokens ? `${agent.tokens} tokens` : ""].filter(Boolean).join(", ");
    const extra = agent.error ? `  ${agent.error.replace(/\s+/g, " ").slice(0, 120)}` : agent.model ? `  ${agent.model}` : "";
    out(`${indent}${mark} ${agent.label}${cost ? `  (${cost})` : ""}${extra}`);
  };
  const printScope = (scope: string, indent: string) => {
    const opened = new Set<string>();
    for (const agent of agents) {
      const own = scopeOf(agent);
      if (own === scope) {
        line(agent, indent);
        continue;
      }
      // The child of this scope that holds the step, which may itself hold deeper ones.
      const path = own === record.runId ? [own] : [record.runId, ...scopePath(record.nested, own)];
      const at = path.indexOf(scope);
      if (at === -1 || at === path.length - 1) continue;
      const child = path[at + 1]!;
      if (opened.has(child)) continue;
      opened.add(child);
      const nested = record.nested?.[child];
      const name = nested?.workflow ?? "nested workflow";
      const where = nested?.branch ? `, branch ${nested.branch}` : "";
      out(`${indent}${nested?.label ? `${nested.label}  (workflow ${name}${where})` : `workflow ${name}${where ? ` (${where.slice(2)})` : ""}`}`);
      printScope(child, `${indent}  `);
    }
  };
  printScope(record.runId, "  ");
}

/** How long the printed reply of sous log --json may be, as every JSON reply. */
const LOG_REPLY_MAX = 8000;

/** The characters an event adds to the printed reply: its lines, indented in the array, and the comma. */
const eventSize = (event: unknown) => `    ${JSON.stringify(event, null, 2).split("\n").join("\n    ")}`.length + 2;

/** sous log --json: the run's events after --after, as many as fit in the reply. Quotes and
 *  backslashes print longer than they are, so the fit is measured on the printed reply, and each
 *  event once. */
function logPage(ctx: Ctx, runId: string, running: boolean, args: Parsed): Reply<object> {
  const asked = wholeFlag(args, "after", 0) ?? 0;
  const page = logAfter(ctx.paths, runId, asked);
  const notes = [
    ...(page.last === undefined ? [] : [`--after ${asked} is past the end of the log, whose last event is ${page.last}. Read it from the start.`]),
    ...(args.flags.follow ? ["--follow does not work with --json. This is one page of the log. Call again with the after it gives."] : []),
  ];
  const shaped = (count: number, forceMore = false) => {
    const events = page.events.slice(0, count);
    const cut = forceMore || count < page.events.length;
    const after = cut ? (events.at(-1)?.seq ?? page.after) : page.after;
    const more = cut || page.more;
    const next: Next[] = [
      ...(page.last === undefined ? [] : [{ call: `sous log ${runId} --json`, does: "gives the log from its first event" }]),
      ...(more || running ? [{ call: `sous log ${runId} --json --after ${after}`, does: more ? "gives the next events" : "gives the events since this page" }] : []),
      ...(running ? [waitNext(runId, "waits until the run ends, pauses or asks")] : []),
    ];
    return { data: { runId, events, after, more }, next };
  };
  const printed = (shape: ReturnType<typeof shaped>) => JSON.stringify({ ...shape.data, notes, next: shape.next }, null, 2).length;
  let count = page.events.length;
  if (printed(shaped(count)) > LOG_REPLY_MAX) {
    // A cut page says more, and names the last seq it keeps, which is no longer than the last of all.
    let total = printed(shaped(count, true));
    while (count > 1 && total > LOG_REPLY_MAX) total -= eventSize(page.events[--count]);
  }
  const { data, next } = shaped(count);
  return reply(data, { notes, next });
}

export async function cmdLog(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const { paths, machine } = ctx;
  let read = readLog(paths, runIdArg(args.positional[0]));
  if (ctx.json) return logPage(ctx, read.runId, read.running, args);
  if (read.text) machine.write(printable(read.text));
  if (!args.flags.follow) return reply({});
  while (read.running) {
    await machine.sleep(400);
    read = followOn(paths, read);
    if (read.text) machine.write(printable(read.text));
  }
  return reply({});
}

/** The log after `read`. A run that goes away while sous follows it is no wrong id, so its
 *  refusal becomes a plain error that exits 1. The pinned test "let sous log -f print the no run
 *  error, and exit 1, when the run goes away while it follows" in reads.test.ts holds this. */
function followOn(paths: Ctx["paths"], read: ReturnType<typeof readLog>): ReturnType<typeof readLog> {
  try {
    return readLog(paths, read.runId, read.end);
  } catch (error) {
    if (error instanceof Refusal) throw new Error(error.message);
    throw error;
  }
}
