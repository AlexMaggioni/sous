// The endpoint session of the program `sous join` opens. The join process makes the session's
// token and hands it to the worker in its join request. The worker serves the session on the run's
// endpoint and names the address in the hold it hands over. With no worker, the join process
// serves the session itself on an endpoint of its own, and no step runs then.

import { randomBytes } from "node:crypto";
import type { CallReply, EndpointSession, RecordedCall, ReportArgs, SessionRef, StepEndpoint, ToolCall } from "../protocol/calls.js";
import { openEndpoint } from "../protocol/endpoint.js";
import { systemWords, WORDS } from "../protocol/words.js";
import type { OnActivity } from "../steps/activity.js";
import { answerReport, type ReportStep } from "../steps/report.js";
import type { Steps } from "../steps/steps.js";
import type { HomePaths } from "./home.js";
import type { JoinTarget } from "./join.js";
import { loadRecord, workerAlive, type JoinRequest } from "./records.js";
import { readHolder, type SessionHolds } from "./session-hold.js";
import { holdFile } from "./store.js";

/** What the person's program needs to reach its session: the address, the token and sous's lines. */
export interface JoinProtocol {
  url: string;
  token: string;
  instructions: string;
}

/** A fresh endpoint token for the person's program. */
export function joinToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The session of the person's program, once takeSession made it the person's with `token`. A hold
 * that names an address gives the worker's session, which lists report alone. A hold with no
 * address while the run's worker runs means the worker could not serve the program, and the join
 * fails with a message that says so: an endpoint of the join process's own would answer that no
 * step runs, for a step that runs. With no worker, it opens an endpoint of its own that serves
 * this one session: report answers that no step runs, and say and start get no_step. close()
 * closes that endpoint, and leaves a worker's session to the worker.
 */
export async function joinEndpoint(paths: HomePaths, target: JoinTarget, token: string, options: { pid?: number } = {}): Promise<{ protocol: JoinProtocol; close(): Promise<void> }> {
  const holder = readHolder(holdFile(paths, target.runId, target.session.sessionId));
  if (holder?.url && holder.pid === (options.pid ?? process.pid)) {
    return { protocol: { url: holder.url, token, instructions: systemWords([]) }, close: async () => {} };
  }
  if (workerAlive(loadRecord(paths, target.runId))) {
    throw new Error("The run's worker could not serve sous's tools to your program, so sous does not open it. Run sous join again.");
  }
  const endpoint = await openEndpoint();
  const noStep: CallReply = { accepted: false, code: "no_step", text: WORDS.refusals.no_step };
  const session = endpoint.session(
    { scope: target.scope, key: target.key, label: target.label },
    { tools: ["say", "start"], reach: [], onCall: (call) => (call.tool === "report" ? { accepted: true, text: WORDS.noStepReport } : noStep) },
    token,
  );
  return { protocol: { url: session.url, token, instructions: session.instructions }, close: () => endpoint.close() };
}

/**
 * A report the joined session's program made that the worker took. `report` is as the step's
 * schema converted it. `call` is the call as the turn's journal row records it, with the turn the
 * person stepped into. A row an older sous saved with no call index gives no turn.
 */
export interface JoinedReport {
  sessionId: string;
  report: ReportArgs;
  call: Omit<RecordedCall, "turn"> & { turn?: number };
}

/** Hears each report the worker takes from a joined session. Stage 2's step end listens here. */
export type OnJoinedReport = (report: JoinedReport) => void;

/**
 * The worker's side: it serves each joined session on the run's endpoint with the token its join
 * request carries, and lists report alone. A report is checked as a driven step's: against the
 * step whose turn last ran in the session, as track() saw it, so a done result that does not fit
 * the step's schema is refused with bad_result and a question from a step with `ask: false` with
 * ask_off. A session no turn of this worker ran in has no step to check against, so its reports
 * are taken as they come. Each call and its reply go in the activity of the turn stepped into, and
 * each report taken goes to onReport. A session joined again closes the one before. The session
 * closes, so its token is dead, once the hold that named the person's process names it no more:
 * a look every holds.pollMs sees it, and so does a call that comes first, which gets an error.
 */
export function joinServer(runId: string, endpoint: StepEndpoint, holds: Pick<SessionHolds, "held" | "pollMs">, options: { onActivity: OnActivity; onReport?: OnJoinedReport }) {
  // given: the hold named the person's process once, so a hold that names it no more means they left.
  const served = new Map<string, { pid: number; session: EndpointSession; given: boolean }>();
  // The step of the turn that last ran in each session, by session id.
  const steps = new Map<string, ReportStep>();
  let timer: NodeJS.Timeout | undefined;
  const drop = (sessionId: string) => {
    served.get(sessionId)?.session.close();
    served.delete(sessionId);
    if (served.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
  const look = () => {
    for (const [sessionId, entry] of served) {
      if (holds.held(runId, sessionId)?.pid === entry.pid) entry.given = true;
      else if (entry.given) drop(sessionId);
    }
  };
  return {
    /** Serve the session `join` asks for, when it carries a token. */
    open(join: JoinRequest): void {
      drop(join.sessionId);
      if (!join.token) return;
      const ref: SessionRef = join.session ?? { scope: runId, key: join.sessionId, label: join.sessionId };
      const step = join.turn === undefined ? undefined : { scope: ref.scope, callIndex: join.turn, label: ref.label };
      const onCall = (call: ToolCall): CallReply => {
        if (holds.held(runId, join.sessionId)?.pid !== join.pid) {
          drop(join.sessionId);
          throw new Error("The person left this session, so its token is dead.");
        }
        const args = call.args as ReportArgs;
        const { reply, taken } = answerReport(args, steps.get(join.sessionId) ?? {});
        if (step) {
          options.onActivity(step, { kind: "tool", tool: "mcp__sous__report", text: JSON.stringify(call.args) });
          options.onActivity(step, { kind: "tool-result", tool: "mcp__sous__report", text: reply.text });
        }
        if (taken) {
          const turn = join.turn === undefined ? {} : { turn: join.turn };
          options.onReport?.({ sessionId: join.sessionId, report: taken, call: { tool: "report", args: call.args, session: ref, ...turn, ...(call.id ? { id: call.id } : {}), reply } });
        }
        return reply;
      };
      served.set(join.sessionId, { pid: join.pid, session: endpoint.session(ref, { tools: [], reach: [], onCall }, join.token), given: false });
      timer ??= setInterval(look, holds.pollMs);
      timer.unref();
    },
    /** The address the person's process `pid` reaches the session on, for the hold it is given. */
    urlOf(sessionId: string, pid: number): string | undefined {
      const entry = served.get(sessionId);
      if (entry?.pid !== pid) return undefined;
      entry.given = true;
      return entry.session.url;
    },
    /** `runner` with each turn's step kept by the session it runs in, to check a joined report against. */
    track<S extends Pick<Steps, "run">>(runner: S): S {
      const run: Steps["run"] = (prompt, call) => {
        const step: ReportStep = { ...(call.label === undefined ? {} : { label: call.label }), ...(call.schema === undefined ? {} : { schema: call.schema }), ...(call.ask === false ? { ask: false } : {}), ...(call.untilDone ? { untilDone: true } : {}) };
        if (call.continueFromSession && !call.fork) steps.set(call.continueFromSession.sessionId, step);
        return runner.run(prompt, { ...call, onSessionOpen: (ref) => (steps.set(ref.sessionId, step), call.onSessionOpen?.(ref)) });
      };
      return { ...runner, run };
    },
  };
}
