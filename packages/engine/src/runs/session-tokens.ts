// The per-session CLI token. When a session's program starts, the worker, or `sous join` on a run
// with no worker, opens a token for it and puts it in the program's SOUS_SESSION_TOKEN. The token
// is the run's id, a dot, and a random part. Its file in the run's records is named by the SHA-256
// of the token, never by the token, and holds the session and its grant. The CLI hashes the token
// and reads the file, since the shell of a Codex step has no network but can read.

import { createHash, randomBytes } from "node:crypto";
import { appendJsonLine, readJsonFile, readJsonLines, writeJsonFile } from "../json-file.js";
import { bootId, processAlive } from "../process-alive.js";
import type { SessionRef } from "../protocol/calls.js";
import { childRef } from "../protocol/children.js";
import type { SessionGrant } from "../protocol/grants.js";
import { defaultGrant } from "../protocol/reach.js";
import type { HomePaths } from "./home.js";
import { openChildStore } from "./persistence/child-lines.js";
import { isRunId, listRecords } from "./records.js";
import { Refusal } from "./refusal.js";
import { childFile, grantFile, removeSessionTokens, sessionTokenFile } from "./store.js";

/** Who calls the CLI from inside a step: the session, its run and its grant as of now. */
export interface SessionCaller {
  runId: string;
  session: SessionRef;
  grant: SessionGrant;
}

/** What a token's file holds: the session, its grant, and the process that opened it, with its
 *  boot, so a worker that starts knows a file a crash left. */
interface TokenFile {
  session: SessionRef;
  grant: SessionGrant;
  pid: number;
  boot?: string;
}

/** The SHA-256 of a token in hex, which names its file and which a request carries. */
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** The run id before the token's first dot, or undefined when the token has none. */
const runOf = (token: string): string | undefined => {
  const runId = token.slice(0, token.indexOf("."));
  return token.includes(".") && isRunId(runId) ? runId : undefined;
};

/**
 * Open a token for `session` of run `runId` and write its file, readable by its owner only. Each
 * call gives a new token. The grant is the session's default unless `options.grant` gives one. The
 * file names the process that opens it, this one unless `options.pid` gives another.
 */
export function openSessionToken(paths: HomePaths, runId: string, session: SessionRef, options: { grant?: SessionGrant; pid?: number } = {}): string {
  const token = `${runId}.${randomBytes(32).toString("hex")}`;
  const boot = bootId();
  const file: TokenFile = { session, grant: options.grant ?? defaultGrant(session), pid: options.pid ?? process.pid, ...(boot ? { boot } : {}) };
  writeJsonFile(sessionTokenFile(paths, runId, tokenHash(token)), file, 0o600);
  return token;
}

/** Save `grant` as the grant of its session in run `runId`, as the worker does when it opens a
 *  step's token, so `sous join` can give the person's program the same grant. */
export function saveSessionGrant(paths: HomePaths, runId: string, grant: SessionGrant): void {
  appendJsonLine(grantFile(paths, runId), grant);
}

/** The grant the worker last saved for `session` of run `runId`, with `session` as its own. When it
 *  saved none, as in a run from before grants were saved, the narrowest grant: no workflow to
 *  start, no session to tell or stop, and no parent. */
export function savedGrant(paths: HomePaths, runId: string, session: SessionRef): SessionGrant {
  const found = readJsonLines<SessionGrant>(grantFile(paths, runId))
    .filter((grant) => grant?.session?.scope === session.scope && grant.session.key === session.key)
    .at(-1);
  return found ? { ...found, session } : { ...defaultGrant(session), run: false };
}

/** Remove the token's file, when its program closes. A token with no file is left as it is. */
export function closeSessionToken(paths: HomePaths, token: string): void {
  const runId = runOf(token);
  if (runId) removeSessionTokens(paths, runId, tokenHash(token));
}

/**
 * Remove the token files of run `runId` that a crash left, as a worker does when it starts: each
 * whose opener ended. A program another process opened and that still runs, such as one `sous
 * join` opened while no worker ran, keeps its token.
 */
export function clearSessionTokens(paths: HomePaths, runId: string): void {
  removeSessionTokens(paths, runId, (file) => {
    const opened = readJsonFile<Partial<TokenFile>>(file);
    return !processAlive(opened?.pid, opened?.boot);
  });
}

/**
 * The caller a token names. The grant's `runs` are the runs whose record says this session
 * started them, and its `children` gain the helpers it started, as the run's child lines say, both
 * read now. A helper that ended stays among them, so a tell or stop of it reaches the step and is
 * refused with step_not_running, as for any step that ended. A token with no file, whether never
 * written, closed, or with no run id before its dot, is refused with outside_grant.
 */
export function callerOf(paths: HomePaths, token: string): SessionCaller {
  const runId = runOf(token);
  const file = runId ? readJsonFile<TokenFile>(sessionTokenFile(paths, runId, tokenHash(token))) : undefined;
  if (!runId || !file?.session || !file.grant) {
    throw new Refusal(
      "outside_grant",
      "SOUS_SESSION_TOKEN names no session that runs now: its program closed, or the token is not one sous gave.",
      "Run sous from the shell of a step that runs now, or ask the person to run the command.",
      null,
    );
  }
  const { session } = file;
  const started = listRecords(paths).filter(({ startedBySession: by }) => by?.scope === session.scope && by.key === session.key);
  const known = new Set(file.grant.children.map((ref) => `${ref.scope}\0${ref.key}`));
  const helpers = openChildStore(childFile(paths, runId))
    .of(session)
    .map((line) => childRef(line.parent.scope, line.name))
    .filter((ref) => !known.has(`${ref.scope}\0${ref.key}`));
  return { runId, session, grant: { ...file.grant, children: [...file.grant.children, ...helpers], runs: started.map((record) => record.runId) } };
}
