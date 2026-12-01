// The endpoint session of the program `sous join` opens. The join process makes the session's
// token and hands it to the worker in its join request. The worker serves the session on the run's
// endpoint and names the address in the hold it hands over. With no worker, the join process
// serves the session itself on an endpoint of its own, and no step runs then.

import { randomBytes } from "node:crypto";
import type { RunJournal } from "../run-rows.js";
import type { CallReply, EndpointRefusal, EndpointSession, ReportArgs, SessionRef, StepEndpoint, ToolCall } from "../protocol/calls.js";
import { openEndpoint } from "../protocol/endpoint.js";
import { systemWords, WORDS } from "../protocol/words.js";
import type { OnActivity } from "../steps/activity.js";
import { goesOn, type JoinedCall } from "../steps/joined.js";
import { answerJoinedReport, stepOf, type ReportStep } from "../steps/report.js";
import type { Steps } from "../steps/steps.js";
import type { HomePaths } from "./home.js";
import type { JoinTarget } from "./join.js";
import { loadRecord, workerAlive, type JoinRequest } from "./records.js";
import { Refusal } from "./refusal.js";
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
    throw new Refusal("join_unserved", "The run's worker could not serve sous's tools to your program, so sous does not open it.", "Run sous join again.", null);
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

/** Hears each call the joined session's program made, refused or taken, with its reply. */
export type OnJoinedCall = (made: JoinedCall) => void;

/** A step as track() saw its last turn start: its call's index, and `ended` once that turn gave the step's value. */
interface Tracked {
  step: ReportStep;
  sessionId?: string;
  index?: number;
  ended: boolean;
}

/**
 * The worker's side: it serves each joined session on the run's endpoint with the token its join
 * request carries, and lists report alone. A report is checked as a driven step's: against the
 * step whose turn last ran in the session, as track() saw it, or else the turn the person stepped
 * into, so a done result that does not fit the step's schema is refused with bad_result and a
 * question from a step with `ask: false` with ask_off. A done report with no result, on a step
 * with no schema, is refused with bad_result too (answerJoinedReport). A session no turn of this
 * worker ran in, as after a resume, has no step to check against, so its reports are refused with
 * no_step until one runs, unless the journal has the row of the turn stepped into: its step ended.
 * A report in a session whose step ended is taken and changes nothing. Each call and its reply,
 * refused here or by the endpoint, go in the activity of the turn stepped into and to onCall, and
 * while the step goes on to the journal, under that turn, before the reply goes back (RunJournal
 * join). The step's next turn in the session reads them there. A session joined again closes the
 * one before. The session closes, so its token is dead, once the hold that named the person's process names it no
 * more: a look every holds.pollMs sees it, and so does a call that comes first, which gets an error.
 */
export function joinServer(runId: string, endpoint: StepEndpoint, holds: Pick<SessionHolds, "held" | "pollMs">, options: { onActivity: OnActivity; onCall?: OnJoinedCall; journal?: () => RunJournal | undefined }) {
  // given: the hold named the person's process once, so a hold that names it no more means they left.
  const served = new Map<string, { pid: number; session: EndpointSession; given: boolean }>();
  // The step of the turn that last ran in each session, by session id, and of each turn, by scope and call index.
  const steps = new Map<string, Tracked>();
  const turns = new Map<string, Tracked>();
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
      // The step the session's turn checks against, and whether it ended: as this worker saw its
      // last turn, or else as the journal row of the turn stepped into has it, after a resume.
      const known = (): { tracked?: Tracked; ended: boolean } => {
        const tracked = steps.get(join.sessionId) ?? (join.turn === undefined ? undefined : turns.get(`${ref.scope}#${join.turn}`));
        if (tracked) return { tracked, ended: tracked.ended };
        const row = step && options.journal?.()?.row(ref.scope, step.callIndex);
        return { ended: row !== undefined && !goesOn(row.result) };
      };
      const answer = (call: { tool: string; args: unknown; id?: string }, reply: CallReply, now = known(), taken?: ReportArgs): CallReply => {
        if (step) {
          options.onActivity(step, { kind: "tool", tool: `mcp__sous__${call.tool}`, text: JSON.stringify(call.args) });
          options.onActivity(step, { kind: "tool-result", tool: `mcp__sous__${call.tool}`, text: reply.text });
        }
        const index = now.tracked?.index ?? join.turn;
        const turn = index === undefined ? {} : { turn: index };
        const made: JoinedCall = { sessionId: join.sessionId, call: { tool: call.tool, args: call.args, session: ref, ...turn, ...(call.id ? { id: call.id } : {}), reply }, ...(taken ? { taken } : {}) };
        if (!now.ended && index !== undefined) options.journal?.()?.join({ ...made.call, turn: index });
        options.onCall?.(made);
        return reply;
      };
      const onCall = (call: ToolCall): CallReply => {
        if (holds.held(runId, join.sessionId)?.pid !== join.pid) {
          drop(join.sessionId);
          throw new Error("The person left this session, so its token is dead.");
        }
        const now = known();
        if (now.ended) return answer(call, { accepted: true, text: WORDS.noStepReport }, now);
        if (!now.tracked) return answer(call, { accepted: false, code: "no_step", text: WORDS.stepUnknown }, now);
        const { reply, taken } = answerJoinedReport(call.args as ReportArgs, now.tracked.step);
        return answer(call, reply, now, taken);
      };
      const onRefused = ({ reply, ...call }: EndpointRefusal) => void answer(call, reply);
      served.set(join.sessionId, { pid: join.pid, session: endpoint.session(ref, { tools: [], reach: [], onCall, onRefused }, join.token), given: false });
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
    /** `runner` with each turn's step kept by the session it runs in and by its call, to check a joined report against. */
    track<S extends Pick<Steps, "run">>(runner: S): S {
      const run: Steps["run"] = async (prompt, call) => {
        const tracked: Tracked = { step: stepOf(call), ...(call.callIndex === undefined ? {} : { index: call.callIndex }), ended: false };
        const keep = (sessionId: string) => (steps.set(sessionId, tracked), (tracked.sessionId = sessionId));
        if (call.callIndex !== undefined) turns.set(`${call.runId ?? runId}#${call.callIndex}`, tracked);
        if (call.continueFromSession && !call.fork) keep(call.continueFromSession.sessionId);
        let value: unknown;
        try {
          value = await runner.run(prompt, { ...call, onSessionOpen: (ref) => (keep(ref.sessionId), call.onSessionOpen?.(ref)) });
          return value;
        } finally {
          tracked.ended = !goesOn(value);
        }
      };
      return { ...runner, run };
    },
  };
}
