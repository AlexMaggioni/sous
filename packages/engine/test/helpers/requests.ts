// Requests written by hand, in the format the header of runs/requests.ts gives, and the answers
// the worker writes, for the tests of the requests folder.

import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomePaths } from "../../src/runs/home.js";
import type { CliResult, RunCli } from "../../src/runs/requests.js";

export const RUN = "mwsvo56a-req001";

/** A token of run `runId`, as the worker opens one: the run id, a dot and a random part. */
export const tokenOf = (runId = RUN) => `${runId}.${randomBytes(32).toString("hex")}`;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const hmac = (token: string, parts: unknown[]) => createHmac("sha256", token).update(JSON.stringify(parts)).digest("hex");

export interface Body {
  argv: string[];
  cwd: string;
  stdin?: string;
  markers?: { CLAUDECODE?: string; CODEX_THREAD_ID?: string };
}

/** The text of a request for `id`, signed with `token`. */
export function requestText(token: string, id: string, body: Body): string {
  const mac = hmac(token, [id, body.argv, body.cwd, body.stdin ?? null, body.markers?.CLAUDECODE ?? null, body.markers?.CODEX_THREAD_ID ?? null]);
  return JSON.stringify({ ...body, hash: sha256(token), mac });
}

export const requestFile = (paths: HomePaths, id: string, runId = RUN) => join(paths.requests, `${runId}.${id}.json`);
export const answerFile = (paths: HomePaths, id: string, runId = RUN) => join(paths.requests, `${runId}.${id}.answer.json`);

/** The request file of `id` for run `runId`, signed with `token`, written under another name and
 *  renamed as the cli writes it. */
export function writeRequest(paths: HomePaths, token: string, id: string, body: Body, runId = RUN): string {
  const file = requestFile(paths, id, runId);
  writeFileSync(`${file}.tmp`, requestText(token, id, body), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return file;
}

export interface Answer extends CliResult {
  mac: string;
}

export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The answer of `id` once the worker wrote it, or a failure after `ms`. */
export async function answerOf(paths: HomePaths, id: string, runId = RUN, ms = 5000): Promise<Answer> {
  const file = answerFile(paths, id, runId);
  for (let waited = 0; waited < ms && !existsSync(file); waited += 20) await sleep(20);
  assert.ok(existsSync(file), `the worker answered no request ${id}`);
  return JSON.parse(readFileSync(file, "utf8")) as Answer;
}

/** A runCli that notes each call and gives `result`. */
export function fakeCli(result: CliResult = { stdout: "out\n", stderr: "err\n", exit: 3 }): { runCli: RunCli; calls: Array<Parameters<RunCli>[0]> } {
  const calls: Array<Parameters<RunCli>[0]> = [];
  return {
    calls,
    runCli: async (call) => {
      calls.push(call);
      return result;
    },
  };
}

/** The refusal code a --json answer prints on stdout. */
export const codeOf = (answer: CliResult) => (JSON.parse(answer.stdout) as { error: { code: string } }).error.code;

/** Wait until `ready` holds, or 5 seconds. */
export async function until(ready: () => boolean, ms = 5000): Promise<void> {
  for (let waited = 0; waited < ms && !ready(); waited += 20) await sleep(20);
}
