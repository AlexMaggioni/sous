// A home with two runs and a token for one session of the first, as a step's shell has it. The
// session-token tests share it.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomePaths } from "@sous-run/engine";
import { openSessionToken, testHome } from "@sous-run/engine/testing";

export const ONE = `export const meta = { name: 'one', description: 'one step' }
return await agent('go', { label: 'go' })`;

export const RUN_A = "mx1aaaaa-runa01";
export const RUN_B = "mx1bbbbb-runb01";
export const LEAD = { scope: RUN_A, key: "lead", label: "lead" };

/** A run record written raw, with the fields the reads need. */
export function record(paths: HomePaths, projectDir: string, runId: string, extra: Record<string, unknown> = {}): void {
  const at = new Date().toISOString();
  writeFileSync(
    join(paths.records, `${runId}.json`),
    JSON.stringify({ runId, workflow: "one", file: join(projectDir, ".sous", "workflows", "one.js"), args: {}, place: "folder", cwd: projectDir, projectDir, priority: "user", origin: "cli", createdAt: at, ...extra }),
  );
}

/** A home with runs A and B, and a token for the session "lead" of run A. */
export function world() {
  const { paths, projectDir } = testHome({ one: ONE });
  record(paths, projectDir, RUN_A);
  record(paths, projectDir, RUN_B);
  const token = openSessionToken(paths, RUN_A, LEAD);
  return { paths, projectDir, token, env: { SOUS_SESSION_TOKEN: token } as NodeJS.ProcessEnv };
}

/** The error of a refused command, after its exit code and error code are checked. */
export function refused(got: { code: number; out: string }, what: string): { code: string; message: string; change: string; call: string | null } {
  assert.equal(got.code, 66, `${what}:\n${got.out}`);
  const error = (JSON.parse(got.out) as { error?: { code: string; message: string; change: string; call: string | null } }).error;
  assert.equal(error?.code, "outside_grant", got.out);
  assert.ok(error.change.length > 0, `the refusal says what to do instead:\n${got.out}`);
  return error;
}
