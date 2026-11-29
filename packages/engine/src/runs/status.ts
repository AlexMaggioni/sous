// sous status: what in the home needs the person, what runs, what waits on its own and what
// finished. It reads the runs once and writes nothing.

import type { HomePaths } from "./home.js";
import type { Who } from "./actions.js";
import { hint, type AnsweredBy } from "./inbox.js";
import { answeredByFor } from "./consent.js";
import { answerCallsFor, listRuns, runDetail } from "./run.js";
import { word } from "./refusal.js";
import { daemonPid } from "./service.js";
import { listClaims } from "./triggers/items.js";
import { readTriggerRequests, readTriggers, type TriggerEntry, type TriggerTerms } from "./triggers/registry.js";
import { readCursor } from "./triggers/store.js";

export interface HomeStatus extends TriggerParts {
  needsYou: Array<{ runId: string; workflow: string; what: string; question?: { id: string; prompt: string; answeredBy: AnsweredBy }; since: string; call: string; sendBack?: string }>;
  running: Array<{ runId: string; workflow: string; minutes: number; tokens: number; steps: string[] }>;
  waiting: Array<{ runId: string; workflow: string; what: string; resumesAt?: string }>;
  finished: Array<{ runId: string; workflow: string; status: string; at: string; branch?: string }>;
  service: { running: boolean };
  /** The runs that ended before the window, so the lists leave them out. Unset when none did. */
  earlier?: number;
}

/** What sous status says of the triggers. */
export interface TriggerParts {
  /** The triggers that are on, and what holds or stopped each. Unset when none is on. */
  triggers?: TriggerStatus[];
  /** Claims a limit or a held trigger keeps from starting. Unset when none waits. */
  claims?: Array<{ key: string; runId: string; trigger: string; held: string; url?: string }>;
  /** Agents' requests to turn a trigger on, until the person answers. Unset when none waits. */
  requests?: Array<TriggerTerms & { trigger: string; workflow: string; projectDir: string; approves?: string[]; command?: string; starts?: string[]; at: string; changed?: string }>;
  /** Why the list of triggers that are on could not be read, such as a hand edit that broke it.
   *  No trigger polls until it is fixed. Unset when it reads. */
  broken?: string;
}

export interface TriggerStatus {
  id: string;
  workflow: string;
  source: string;
  /** polling; held until the person releases it; stopped until the person turns it on again; failing polls. */
  state: "polling" | "held" | "stopped" | "failing";
  why?: string;
  lastGood?: string;
  /** When the next poll is due. */
  nextAt?: string;
  /** The command that moves it on, when the person has to act. */
  call?: string;
}

/** How far back finished runs show when no --since is given. */
const DAY_MS = 24 * 3600_000;
const UNIT_MS = { m: 60_000, h: 3600_000, d: DAY_MS } as const;

/** The window a --since value names, such as 30m, 12h or 3d, in ms. Undefined when it names none. */
export function sinceWindow(text: string): number | undefined {
  const match = /^(\d+)([mhd])$/.exec(text);
  const count = Number(match?.[1]);
  return match && count > 0 ? count * UNIT_MS[match[2] as keyof typeof UNIT_MS] : undefined;
}

/** The home now. Runs that ended show while they ended within `since`, 24 hours by default. The
 *  answer calls are for `who`, the person when not given. With `runs`, as a step's session reads
 *  it, only those runs and their claims show, and no agent's request to turn a trigger on. */
export function homeStatus(paths: HomePaths, now: Date, options: { since?: string; who?: Who; runs?: string[] } = {}): HomeStatus {
  const window = options.since === undefined ? DAY_MS : sinceWindow(options.since);
  if (window === undefined) throw new Error(`--since takes a count and a unit, such as 30m, 12h or 3d, not "${options.since}"`);
  const status: HomeStatus = { needsYou: [], running: [], waiting: [], finished: [], service: { running: daemonPid(paths) !== undefined } };
  let earlier = 0;
  const inReach = (runId: string) => !options.runs || options.runs.includes(runId);
  for (const run of listRuns(paths).filter(({ record }) => inReach(record.runId))) {
    const { record, word } = run;
    const base = { runId: record.runId, workflow: record.workflow };
    const at = run.changedAt ?? record.createdAt;
    if (run.status === "asks") {
      for (const q of run.questions) {
        // An agent's question is answered in its session, so its call steps in. A caller that
        // cannot reach the person, such as a step of a run, gets no answer call.
        const [call = q.answeredBy === "join" ? hint(q) : `sous show ${record.runId} --json`, sendBack] = answerCallsFor(paths, q, options.who);
        status.needsYou.push({ ...base, what: "asks", question: { id: q.id, prompt: q.prompt, answeredBy: answeredByFor(q, record) }, since: q.askedAt, call, ...(sendBack ? { sendBack } : {}) });
      }
    } else if (run.status === "running" || run.status === "pending" || run.status === "starting") {
      const detail = runDetail(paths, record.runId);
      status.running.push({ ...base, minutes: Math.floor((now.getTime() - Date.parse(record.createdAt)) / 60_000), tokens: detail.tokens ?? 0, steps: detail.running });
    } else if (run.pause?.resumeAt) {
      status.waiting.push({ ...base, what: word, resumesAt: run.pause.resumeAt.toISOString() });
    } else if (run.unfinished) {
      status.needsYou.push({ ...base, what: word, since: at, call: `sous show ${record.runId} --json` });
    } else if (now.getTime() - Date.parse(at) > window) {
      earlier++;
    } else if (run.status === "completed") {
      status.finished.push({ ...base, status: run.status, at, ...(record.branch ? { branch: record.branch } : {}) });
    } else {
      status.needsYou.push({ ...base, what: word, since: at, call: `sous show ${record.runId} --json` });
    }
  }
  const { claims, requests, ...triggers } = triggerStatus(paths);
  const held = claims?.filter((claim) => inReach(claim.runId));
  return { ...status, ...(earlier ? { earlier } : {}), ...triggers, ...(held?.length ? { claims: held } : {}), ...(requests && !options.runs ? { requests } : {}) };
}

/** The triggers that are on, the claims a limit holds, and the agents' requests. */
export function triggerStatus(paths: HomePaths): TriggerParts {
  let entries: TriggerEntry[] = [];
  let broken: string | undefined;
  try {
    entries = readTriggers(paths);
  } catch (error) {
    // The status still shows the runs and the requests. The round refuses to poll until the file is fixed.
    broken = (error as Error).message;
  }
  const triggers: TriggerStatus[] = entries.map((trigger) => {
    const cursor = readCursor(paths, trigger.id);
    const base = { id: trigger.id, workflow: trigger.name, source: trigger.source.name, ...(cursor?.lastGood ? { lastGood: cursor.lastGood } : {}), ...(cursor?.nextAt ? { nextAt: cursor.nextAt } : {}) };
    if (trigger.stopped) return { ...base, state: "stopped", why: trigger.stopped, call: `sous trigger on ${word(trigger.file)} --project ${word(trigger.projectDir)}` };
    if (trigger.held) return { ...base, state: "held", why: trigger.held, call: `sous trigger release ${trigger.id}` };
    if (cursor?.failures) return { ...base, state: "failing", why: `${cursor.failures} polls failed: ${cursor.error ?? "no reason given"}` };
    return { ...base, state: "polling" };
  });
  const claims = listClaims(paths)
    .filter((claim) => claim.state === "claimed" && claim.held && claim.by.kind === "trigger")
    .map((claim) => ({ key: claim.key, runId: claim.runId, trigger: claim.by.kind === "trigger" ? claim.by.trigger : "", held: claim.held!, ...(claim.url ? { url: claim.url } : {}) }));
  const requests = readTriggerRequests(paths).map((request) => ({
    trigger: request.trigger,
    workflow: request.workflow,
    projectDir: request.projectDir,
    ...(request.approves?.length ? { approves: request.approves } : {}),
    ...pickTerms(request),
    ...(request.command ? { command: request.command } : {}),
    ...(request.starts?.length ? { starts: request.starts } : {}),
    at: request.at,
    ...(request.changed ? { changed: request.changed } : {}),
  }));
  return { ...(triggers.length ? { triggers } : {}), ...(claims.length ? { claims } : {}), ...(requests.length ? { requests } : {}), ...(broken ? { broken } : {}) };
}

/** One line for an agent's session start, or "" when nothing needs the person. With `reach`, only
 *  those runs count. */
export function statusLine(paths: HomePaths, now: Date, reach?: string[]): string {
  const runs = new Map<string, string>();
  const status = homeStatus(paths, now, reach ? { runs: reach } : {});
  for (const entry of status.needsYou) runs.set(entry.runId, entry.what);
  // No trigger polls while its list does not read, so the person needs to hear of it.
  const broken = status.broken ? " The list of triggers does not read, so no trigger polls." : "";
  if (!runs.size) return broken ? `sous:${broken} Tell the person, and run sous status for details.` : "";
  const counts = new Map<string, number>();
  for (const what of runs.values()) {
    const kind = what === "asks" || what === "failed" || what === "stopped" ? what : "paused";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => `${n} ${n === 1 ? "run" : "runs"} ${VERBS[kind as keyof typeof VERBS][n === 1 ? 0 : 1]}`);
  const listed = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `sous: ${listed}.${broken} Tell the person, and run sous status for details.`;
}

/** What a run that needs the person did, for one run and for several. */
const VERBS = {
  asks: ["asks a question", "ask questions"],
  failed: ["failed", "failed"],
  stopped: ["stopped", "stopped"],
  paused: ["waits for a person", "wait for a person"],
} as const;

/** A request's terms alone. */
const pickTerms = ({ source, sourceFile, watch, events, from, inputs, limits }: TriggerTerms): TriggerTerms => ({ source, ...(sourceFile ? { sourceFile } : {}), watch, ...(events ? { events } : {}), ...(from !== undefined ? { from } : {}), ...(inputs ? { inputs } : {}), limits });
