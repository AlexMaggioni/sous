// A step's session on the run's MCP endpoint, as the steps module keeps it. The endpoint gives each
// session its address and token. A step's turns that keep their program open (StepRequest.hold)
// keep their endpoint session too, by run and session key, since the program keeps the address and
// token it started with. Any other call opens one for itself and closes it at its end.
//
// Each call that runs takes the session for its turns. The session answers `report` against the
// call's step (report.ts), records each call, accepted or refused, and keeps the last accepted
// report, which ends the step's turn. The stop hook asks it whether a turn holds an accepted report.

import type { StepResult } from "@sous-run/harnesses";
import type { CallIds, EndpointSession, RecordedCall, RefusalCode, ReportArgs, SessionRef, StepEndpoint, ToolCall } from "../protocol/calls.js";
import { WORDS } from "../protocol/words.js";
import type { StepRequest } from "./agent-run.js";
import { answerReport } from "./report.js";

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
  /** The program's session the entry serves, once a turn named it. */
  programSession?: string;
  current?: { call: StepRequest; ref: SessionRef; reports: CallReports };
}

/** The endpoint's part of one call: what the step's program gets, and what its turns reported. */
export interface CallSession {
  /** reportedDone says whether a program turn holds an accepted report and the last one is done. */
  protocol: { url: string; token: string; instructions: string; reportedDone: (turnId: string) => boolean };
  reports: CallReports;
  /**
   * Records the sous calls of a turn's result that sous's own hook refused, which never reached
   * the endpoint: a subagent's with `subagent`, any other with `outside_grant`. Each goes in its
   * place among the calls the endpoint recorded, by the order of the program's tool use ids.
   */
  hookRefused(result: Pick<StepResult, "toolCalls">): void;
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

/** The ids a call is recorded with: the program's own id of the call. */
const idOf = (ids: { id?: string }) => (ids.id === undefined ? {} : { id: ids.id });

/** The session a call's turns run in, as its recorded calls name it. */
const refOf = (call: StepRequest): SessionRef => {
  const label = call.label ?? "agent";
  return { scope: call.runId ?? "run", key: call.sessionKey ?? label, label };
};

export function createStepSessions(endpoint: StepEndpoint): StepSessions {
  const kept = new Map<string, Entry>();

  const record = (entry: Entry, call: { tool: string; args: unknown } & CallIds, reply: RecordedCall["reply"]) => {
    const current = entry.current;
    if (!current) return;
    current.reports.calls.push({ tool: call.tool, args: call.args, session: current.ref, turn: current.call.callIndex ?? 0, ...idOf(call), reply });
  };

  const answer = (entry: Entry, call: ToolCall) => {
    const current = entry.current;
    if (!current) return { accepted: false as const, code: "no_step" as const, text: WORDS.refusals.no_step };
    if (call.tool !== "report") {
      const reply = { accepted: false as const, code: "outside_grant" as const, text: WORDS.refusals.outside_grant };
      record(entry, call, reply);
      return reply;
    }
    const step = current.call;
    const { reply, taken } = answerReport(call.args, { ...(step.label === undefined ? {} : { label: step.label }), ...(step.schema === undefined ? {} : { schema: step.schema }), ...(step.ask === false ? { ask: false } : {}), ...(step.untilDone ? { untilDone: true } : {}) });
    record(entry, call, reply);
    if (taken !== undefined) {
      current.reports.last = taken;
      if (call.turnId !== undefined) current.reports.turns.add(call.turnId);
    }
    return reply;
  };

  const start = (call: StepRequest): Entry => {
    let entry: Entry | undefined;
    const session = endpoint.session(refOf(call), {
      tools: [],
      reach: [],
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
      const { url, token, instructions } = entry.session;
      const own = entry;
      const ref = refOf(call);
      return {
        // The turn must hold an accepted report, and the call's last accepted report must be done.
        // The last accepted report counts (DESIGN), so a later working report keeps the goal going.
        protocol: { url, token, instructions, reportedDone: (turnId) => reports.turns.has(turnId) && reports.last?.status === "done" },
        reports,
        hookRefused(result) {
          const made = result.toolCalls ?? [];
          const order = new Map(made.flatMap((one, index) => (one.id === undefined ? [] : [[one.id, index] as const])));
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
