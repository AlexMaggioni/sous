// A step's session on the run's MCP endpoint, as the steps module keeps it. The endpoint gives each
// session its address and token. A step's turns that keep their program open (StepRequest.hold)
// keep their endpoint session too, by run and session key, since the program keeps the address and
// token it started with. Any other call opens one for itself and closes it at its end.
//
// Each call that runs takes the session for its turns. The session answers `report` against the
// call's step (report.ts) and `say` against the call's grant (say.ts), records each call, accepted
// or refused, and keeps the last accepted report, which ends the step's turn. The stop hook asks it
// whether a turn holds an accepted report. A kept session whose call's turn ended rests between two
// turns, and the steering board asks which sessions do, for a tell no turn can read.
//
// Only the step's own session reports and starts helpers. Claude Code's hook refuses a subagent's
// report and start with the text the session gives it, and the call never reaches the endpoint.
// A Codex subagent's call does reach it, with the child's own thread, so the session refuses a
// report or start that comes with a parent thread, or from another thread than the program session
// its call runs in, with `subagent`. It records the call with the child's thread and counts it as
// refused, and the call sets no report of the step's turn. A subagent's say counts as its
// session's: it is answered as the session's own, and recorded with the subagent's id.

import type { StepResult } from "@sous-run/harnesses";
import type { CallIds, EndpointSession, RecordedCall, RefusalCode, ReportArgs, SessionRef, StepEndpoint, ToolCall } from "../protocol/calls.js";
import { checkStart, listedTools, reach, resolveGrant, type SessionGrant, type TurnGrant } from "../protocol/grants.js";
import { reachLine, WORDS } from "../protocol/words.js";
import type { StepRequest } from "./agent-run.js";
import { answerReport, stepOf } from "./report.js";
import { answerSay } from "./say.js";
import type { SteeringBoard } from "./steering.js";

/** What one call's turns did on the endpoint: each call in order, the last accepted report and the program turns that hold one. */
export interface CallReports {
  calls: RecordedCall[];
  last?: ReportArgs;
  /** The program's own ids of the turns with an accepted report, for the stop hook. */
  turns: Set<string>;
}

/** One session on the endpoint, and the call whose turns run in it now. */
interface Entry {
  session: EndpointSession;
  /** The program's session the entry serves, once a turn named it: on Codex, the session's own thread. */
  programSession?: string;
  current?: { call: StepRequest; ref: SessionRef; reports: CallReports };
  /** The session of the last call that took the entry, which a kept entry keeps between turns,
   *  and that call's index, whose activity shows a tell queued between them. */
  last?: { session: SessionRef; callIndex?: number };
}

/** The endpoint's part of one call: what the step's program gets, and what its turns reported. */
export interface CallSession {
  /**
   * reportedDone says whether a program turn holds an accepted report and the last one is done.
   * subagentRefusal is what the program's hook answers a subagent's report or start.
   */
  protocol: { url: string; token: string; instructions: string; subagentRefusal: string; reportedDone: (turnId: string) => boolean };
  reports: CallReports;
  /**
   * Records the sous calls of a turn's result that sous's own hook refused, which never reached
   * the endpoint: a subagent's with `subagent`, any other with `outside_grant`. Each goes in its
   * place among the calls the endpoint recorded, by the order of the program's tool use ids. A
   * recorded call that the result gives a subagent takes the subagent's id.
   */
  hookRefused(result: Pick<StepResult, "toolCalls">): void;
  /** The program named the session the call's turns run in, before the turn starts. A Codex call from another thread is a subagent's. */
  named(programSession: string): void;
  /** Ends the call's part. `programSession` names the program's session when one opened, and `close` closes a kept session too. */
  end(programSession: string | undefined, close: boolean): void;
}

export interface StepSessions {
  open(call: StepRequest): CallSession;
  /** Closes the kept session of the program's session `sessionId`, or every kept one. */
  release(sessionId?: string): void;
}

/** The prefix of the sous tools' names as the programs give them. */
const SOUS = "mcp__sous__";

/** The sous tools that only the step's own session calls. */
const OWN = new Set(["report", "start"]);

/**
 * The subagent that made a Codex call: its own thread, when the call names a parent thread or
 * comes from another thread than the session's own. Undefined for the session's own call, and for
 * a call with no parent while the session's thread is not known yet. A call with a parent and no
 * thread of its own names an "unknown" subagent.
 */
const subagentOf = (call: CallIds, own: string | undefined): string | undefined => {
  if (call.parentThreadId !== undefined) return call.threadId ?? "unknown";
  return call.threadId !== undefined && own !== undefined && call.threadId !== own ? call.threadId : undefined;
};

/** The ids a call is recorded with: the program's own id of the call. */
const idOf = (ids: { id?: string }) => (ids.id === undefined ? {} : { id: ids.id });

/** The session a call's turns run in, as its recorded calls name it. */
export const refOf = (call: Pick<StepRequest, "label" | "runId" | "sessionKey">): SessionRef => {
  const label = call.label ?? "agent";
  return { scope: call.runId ?? "run", key: call.sessionKey ?? label, label };
};

/** A call's grant, from the `can` of its session, and its turn, with the room the turn is in. */
export const grantOf = (call: Pick<StepRequest, "can" | "ask" | "room" | "label" | "runId" | "sessionKey">): { grant: SessionGrant; turn: TurnGrant } => {
  const room = call.room && { name: call.room.name, members: call.room.members, ...(call.room.decider === undefined ? {} : { decider: call.room.decider }) };
  return { grant: resolveGrant(call.can, refOf(call)), turn: { ask: call.ask !== false, step: true, ...(room ? { room } : {}) } };
};

/** The labels a call's turn reaches, which end each refusal's text. */
const reachOf = (call: StepRequest): string[] => {
  const { grant, turn } = grantOf(call);
  return reach(grant, turn).map((ref) => ref.label);
};

/** The sessions on the endpoint. `board` learns from them which sessions rest between two turns. */
export function createStepSessions(endpoint: StepEndpoint, board?: Pick<SteeringBoard, "rests">): StepSessions {
  const kept = new Map<string, Entry>();
  board?.rests((label, scope) => [...kept.values()].flatMap(({ current, last }) => (!current && last?.session.label === label && last.session.scope === scope ? [last] : [])));

  const record = (entry: Entry, call: { tool: string; args: unknown } & CallIds, reply: RecordedCall["reply"], extra: Pick<RecordedCall, "subagent" | "message"> = {}) => {
    const current = entry.current;
    if (!current) return;
    const { subagent, message } = extra;
    current.reports.calls.push({ tool: call.tool, args: call.args, session: current.ref, turn: current.call.callIndex ?? 0, ...idOf(call), ...(subagent === undefined ? {} : { subagent }), ...(message ? { message } : {}), reply });
  };

  // A subagent's report or start, refused before any other check, and recorded with its thread.
  const screen = (entry: Entry, call: { tool: string; args: unknown } & CallIds) => {
    const subagent = entry.current && OWN.has(call.tool) ? subagentOf(call, entry.programSession) : undefined;
    if (subagent === undefined) return undefined;
    const reply = { accepted: false as const, code: "subagent" as const, text: WORDS.refusals.subagent };
    record(entry, call, reply, { subagent });
    return reply;
  };

  const answer = (entry: Entry, call: ToolCall) => {
    const current = entry.current;
    if (!current) return { accepted: false as const, code: "no_step" as const, text: WORDS.refusals.no_step };
    if (call.tool === "say") {
      const { grant, turn } = grantOf(current.call);
      const { reply, message } = answerSay(grant, turn, call.args);
      record(entry, call, reply, { subagent: subagentOf(call, entry.programSession), ...(message ? { message } : {}) });
      return reply;
    }
    if (call.tool !== "report") {
      // A start goes through the grant. One the grant allows is not carried until stage 5, and its
      // reply says so, with the labels in reach.
      const { grant, turn } = grantOf(current.call);
      const checked = checkStart(grant, turn);
      const allowed = `${WORDS.grant.notCarried.start} ${reachLine(reach(grant, turn).map((ref) => ref.label))}`;
      const reply = checked.ok ? { accepted: false as const, code: "outside_grant" as const, text: allowed } : checked.reply;
      record(entry, call, reply);
      return reply;
    }
    const step = current.call;
    const { reply, taken } = answerReport(call.args, stepOf(step));
    record(entry, call, reply);
    if (taken !== undefined) {
      current.reports.last = taken;
      if (call.turnId !== undefined) current.reports.turns.add(call.turnId);
    }
    return reply;
  };

  const start = (call: StepRequest): Entry => {
    let entry: Entry | undefined;
    // The tools are fixed when the program starts, so a held session keeps its first turn's.
    const { grant, turn } = grantOf(call);
    const session = endpoint.session(refOf(call), {
      tools: listedTools(grant, turn).filter((tool) => tool !== "report"),
      reach: reachOf(call),
      screen: (call) => screen(entry!, call),
      onCall: (toolCall) => answer(entry!, toolCall),
      onRefused: (refusal) => record(entry!, refusal, refusal.reply),
      reported: (turnId) => entry?.current?.reports.turns.has(turnId) ?? false,
    });
    entry = { session };
    return entry;
  };

  const close = (key: string, entry: Entry) => {
    entry.session.close();
    if (kept.get(key) === entry) kept.delete(key);
  };

  return {
    open(call) {
      const key = call.hold && call.sessionKey !== undefined ? `${call.runId ?? "run"}\n${call.sessionKey}` : undefined;
      let entry = key === undefined ? undefined : kept.get(key);
      if (!entry) {
        entry = start(call);
        if (key !== undefined) kept.set(key, entry);
      }
      const reports: CallReports = { calls: [], turns: new Set() };
      entry.current = { call, ref: refOf(call), reports };
      entry.last = { session: entry.current.ref, ...(call.callIndex === undefined ? {} : { callIndex: call.callIndex }) };
      const { url, token, instructions } = entry.session;
      const own = entry;
      const ref = refOf(call);
      return {
        // The turn must hold an accepted report, and the call's last accepted report must be done.
        // The last accepted report counts (DESIGN), so a later working report keeps the goal going.
        protocol: { url, token, instructions, subagentRefusal: WORDS.refusals.subagent, reportedDone: (turnId) => reports.turns.has(turnId) && reports.last?.status === "done" },
        reports,
        hookRefused(result) {
          const made = result.toolCalls ?? [];
          const order = new Map(made.flatMap((one, index) => (one.id === undefined ? [] : [[one.id, index] as const])));
          // A call that reached the endpoint names no subagent on Claude Code: the result does.
          for (const recorded of reports.calls) {
            const subagent = recorded.id === undefined ? undefined : made.find((one) => one.id === recorded.id)?.subagent;
            if (recorded.subagent === undefined && subagent !== undefined) recorded.subagent = subagent;
          }
          for (const [index, one] of made.entries()) {
            if (!one.hook || !one.tool.startsWith(SOUS)) continue;
            const code: RefusalCode = one.subagent === undefined ? "outside_grant" : "subagent";
            const reply = { accepted: false as const, code, text: one.error ?? WORDS.refusals[code] };
            // In its place by tool use id: before the first recorded call the program made after it.
            const later = reports.calls.findIndex((recorded) => recorded.id !== undefined && (order.get(recorded.id) ?? -1) > index);
            const at = later < 0 ? reports.calls.length : later;
            reports.calls.splice(at, 0, { tool: one.tool.slice(SOUS.length), args: one.args, session: ref, turn: call.callIndex ?? 0, ...idOf(one), ...(one.subagent === undefined ? {} : { subagent: one.subagent }), reply });
          }
        },
        named(programSession) {
          own.programSession = programSession;
        },
        end(programSession, closing) {
          if (own.current?.reports === reports) own.current = undefined;
          if (programSession !== undefined) own.programSession = programSession;
          if (key === undefined || closing) close(key ?? "", own);
        },
      };
    },
    release(sessionId) {
      for (const [key, entry] of [...kept]) if (sessionId === undefined || entry.programSession === sessionId) close(key, entry);
    },
  };
}
