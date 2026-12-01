// A sandboxed step's sous. Under SOUS_SANDBOXED=1 the step's program may not write sous's home, so
// a command that writes goes to the run's worker as a request in the requests folder, signed with
// the step's session token. The worker runs it and answers what it printed and its exit code, and
// sous prints that answer as its own (DESIGN.md "Requests"). A read runs in the step's shell and
// writes nothing.

import { dropRequest, loadRecord, readAnswer, Refusal, requestRun, requestWaiting, workerAlive, writeRequest, type CallerMarkers, type CliResult, type HomePaths, type RequestBody } from "@sous-run/engine";
import type { Parsed } from "./args.js";

/** How long sous waits for a worker to answer when none ran as sous wrote the request. */
const PICKUP_MS = 10_000;
/** How often sous looks for the answer. */
const POLL_MS = 50;

/** Whether sous runs in a sandboxed step's shell, where it writes nothing in the home itself: no
 *  traced call, no write probe and no seed of the approvals. */
export const sandboxed = (env: NodeJS.ProcessEnv): boolean => env.SOUS_SANDBOXED === "1";

/** The session token of a sandboxed step's shell, or undefined outside one. */
export function sandboxedToken(env: NodeJS.ProcessEnv): string | undefined {
  return sandboxed(env) && env.SOUS_SESSION_TOKEN ? env.SOUS_SESSION_TOKEN : undefined;
}

/** Whether the command reads its stdin, so sous reads it before it sends the request. Only
 *  `sous account add` does, which a step may not run today. */
export const readsStdin = (command: string, args: Parsed): boolean => command === "account" && args.positional[0] === "add";

/** The markers of the program that calls, as the env gives them. */
export function markersOf(env: NodeJS.ProcessEnv): CallerMarkers {
  return { ...(env.CLAUDECODE === undefined ? {} : { CLAUDECODE: env.CLAUDECODE }), ...(env.CODEX_THREAD_ID === undefined ? {} : { CODEX_THREAD_ID: env.CODEX_THREAD_ID }) };
}

/** A worker by its pid and boot, as a run record names it. */
type Worker = { pid?: number; boot?: string };

/** Whether `now` is the worker `owner` names: the same pid and boot. */
const sameWorker = (now: Worker | undefined, owner: Worker): boolean => now?.pid === owner.pid && now?.boot === owner.boot;

/** The worker the record names while it runs, or undefined. */
const runningWorker = (record: Worker | undefined): Worker | undefined => (record && workerAlive(record) ? { pid: record.pid, boot: record.boot } : undefined);

/**
 * Send `body` to the worker of the token's run and wait for its answer.
 *
 * The wait gives the worker `pickupMs` to take the request. Once it took it, the wait lasts while
 * the worker that ran when sous wrote the request still runs: the same pid and boot in the run
 * record. A worker that starts later clears the folder first (runs/worker.ts), so it never answers
 * a request written before it, and a removed request reads like a taken one. When no worker ran at
 * the write, the wait gives one `pickupMs`. When the wait ends without an answer, sous removes the
 * request if no worker took it, and refuses with no_worker (exit 66), saying whether the command
 * ran. When the remove finds the request taken and the worker that ran at the write still runs,
 * that worker took it in the meantime, so the wait goes on.
 *
 * An answer whose signature does not hold is refused with outside_grant. It too removes the
 * request when no worker took it, and otherwise says the command may have run.
 */
export async function throughWorker(paths: HomePaths, token: string, body: RequestBody, pickupMs = PICKUP_MS): Promise<CliResult> {
  const owner = runningWorker(loadRecord(paths, requestRun(token)));
  const sent = writeRequest(paths, token, body);
  const command = `sous ${body.argv[0] ?? ""}`.trim();
  const show = `sous show ${sent.runId} --json`;
  const start = Date.now();
  // Once the wait ends, sous looks for the answer once more, since the worker may have answered
  // and ended since the last look.
  let last = false;
  for (;;) {
    const answer = readAnswer(paths, token, sent);
    if (answer === "forged") {
      const ran = dropRequest(paths, sent) ? "The worker had not taken the request, so the command did not run." : "The worker took the request, so the command may have run.";
      throw new Refusal("outside_grant", `The answer to ${command} does not carry the signature of this session, so sous takes it for a refusal. ${ran}`, "Something other than the run's worker wrote the answer. Tell the person, and read the run to see what the command did.", show);
    }
    if (answer) return answer;
    if (last) {
      const dropped = dropRequest(paths, sent);
      // The worker may take the request between the look that found it waiting and the remove.
      // Then it runs the command, so the wait goes on while that worker runs.
      if (!dropped && owner && sameWorker(runningWorker(loadRecord(paths, sent.runId)), owner)) last = false;
      else
        throw new Refusal(
          "no_worker",
          dropped
            ? `no worker of run ${sent.runId} took ${command}, so the command did not run.`
            : `the worker of run ${sent.runId} ended before it answered ${command}, so sous cannot tell whether the command ran.`,
          "A sandboxed step's sous commands that write go through its run's worker. Ask the person to run the command, or run it again while the run's worker runs.",
          show,
        );
    } else {
      const late = Date.now() - start >= pickupMs;
      last = owner ? !sameWorker(runningWorker(loadRecord(paths, sent.runId)), owner) || (late && requestWaiting(paths, sent)) : late;
      if (last) continue;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
