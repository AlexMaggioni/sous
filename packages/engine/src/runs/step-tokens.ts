// The session tokens of a worker's steps. Each agent step's program gets SOUS_SESSION_TOKEN, the
// token of its own session, with the grant its sous tools check (Steps.grantOf), and each script
// step's command gets one with the default grant. A kept program's later turns keep the token, and
// the grant, of the turn that started it. The helpers a session starts later reach the CLI through
// the run's child lines, which callerOf reads at each call (runs/session-tokens.ts). The worker
// saves each agent step's grant in the run's records, for the token sous join opens, and a step
// the engine replays on a resume saves the grant of the script as it is now. A
// token's file goes when its program closes: at the end of a turn that keeps no program, when the
// engine releases a kept one or a person steps into it, and when the worker ends.
// Each agent step's program also gets the run's kept-out list and SOUS_SANDBOXED=1, so its sandbox
// keeps sous's data out and its writing sous commands go through the worker (runs/requests.ts). A
// script step's command gets neither: it runs the script the person wrote (DESIGN.md "Grants").

import type { ActivityStep } from "../steps/activity.js";
import type { StepRequest } from "../steps/agent-run.js";
import type { ReplayedStep } from "../steps/agent-runner.js";
import type { Steps } from "../steps/steps.js";
import type { HomePaths } from "./home.js";
import { keepOut } from "./keep-out.js";
import { closeSessionToken, openSessionToken, saveSessionGrant, tokenHash } from "./session-tokens.js";

/** The steps of run `runId` with a token in each program's env, `codeSession`, which opens the
 *  token of one script step's command, and `tokens`, each token open now by its SHA-256 in hex,
 *  for the requests its programs send (runs/requests.ts). `given.cwd` is the folder of a step that
 *  names none, so every agent step gets both the kept-out list and the marker. `given.env` is the
 *  environment git runs in to find a step's repository (the worker's own, since this module reads
 *  no environment), and `given.dryRun` runs no git, since a dry run starts no program. */
export function withSessionTokens(
  paths: HomePaths,
  runId: string,
  steps: Steps,
  given: { cwd: string; env?: NodeJS.ProcessEnv; dryRun?: boolean },
): Steps & { codeSession(step?: ActivityStep): { env: Record<string, string>; close(): void }; tokens: ReadonlyMap<string, string> } {
  const tokens = new Map<string, string>();
  const shut = (token: string) => {
    tokens.delete(tokenHash(token));
    closeSessionToken(paths, token);
  };
  // The token of each session whose program a held turn keeps open, by session id. A later turn
  // in that program has the env of the turn that started it, so it keeps the same token.
  const kept = new Map<string, string>();
  const close = (sessionId: string) => {
    const token = kept.get(sessionId);
    kept.delete(sessionId);
    if (token) shut(token);
  };
  // The session of a step, by the engine's key: a handle's label, or an agent() step's own key.
  const sessionOf = (call: ReplayedStep) => ({ scope: call.runId ?? runId, key: call.sessionKey ?? call.label ?? "agent", label: call.label ?? "agent" });
  // sous join gives the person's program the grant the worker last saved for the session.
  const save = (call: ReplayedStep) => {
    const grant = { ...steps.grantOf(call), session: sessionOf(call) };
    saveSessionGrant(paths, runId, grant);
    return grant;
  };
  const open = (scope: string, key: string, label: string, call?: StepRequest) => {
    const session = { scope, key, label };
    const grant = call && save(call);
    const token = openSessionToken(paths, runId, session, grant ? { grant } : {});
    tokens.set(tokenHash(token), token);
    return token;
  };

  const run = async (prompt: string, call: StepRequest): Promise<unknown> => {
    const resumed = call.continueFromSession && !call.fork ? call.continueFromSession.sessionId : undefined;
    const reused = resumed === undefined ? undefined : kept.get(resumed);
    if (resumed !== undefined) kept.delete(resumed);
    const { scope, key, label } = sessionOf(call);
    const token = reused ?? open(scope, key, label, call);
    let opened = resumed;
    let keeps = false;
    try {
      const onSessionOpen: StepRequest["onSessionOpen"] = (ref) => {
        opened = ref.sessionId;
        call.onSessionOpen?.(ref);
      };
      const sandbox = keepOut(paths, call.cwd ?? given.cwd, given.env, { git: given.dryRun !== true });
      const env = { ...call.env, SOUS_SESSION_TOKEN: token, SOUS_SANDBOXED: "1" };
      const result = await steps.run(prompt, { ...call, env, sandbox, onSessionOpen });
      // A held turn that ends well keeps its program open for the session's next turn.
      keeps = call.hold === true && opened !== undefined;
      return result;
    } finally {
      if (keeps) kept.set(opened!, token);
      else shut(token);
    }
  };

  return {
    ...steps,
    run,
    tokens,
    // A replayed step runs no turn, but its session's grant is the script's as it is now.
    replayed(call) {
      try {
        save(call);
      } catch {
        // A grant the worker could not save leaves the one it saved before, as a failed write of
        // a live turn's token would.
      }
      steps.replayed?.(call);
    },
    async release(sessionId) {
      try {
        await steps.release(sessionId);
      } finally {
        close(sessionId);
      }
    },
    async join(joinRunId, sessionId, pid) {
      try {
        await steps.join(joinRunId, sessionId, pid);
      } finally {
        // The kept program closed, and the person's program gets its own token from sous join.
        close(sessionId);
      }
    },
    async dispose() {
      try {
        await steps.dispose();
      } finally {
        for (const sessionId of [...kept.keys()]) close(sessionId);
      }
    },
    codeSession(step) {
      // A code step has no engine session, so its key is its call's, which no script can name.
      const token = open(step?.scope ?? runId, ` code ${step?.callIndex ?? 0}`, step?.label ?? "code");
      return { env: { SOUS_SESSION_TOKEN: token }, close: () => shut(token) };
    },
  };
}
