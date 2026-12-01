// The per-session CLI token. When a session's program starts, the worker writes a file in the
// run's records named by the SHA-256 of the token, never by the token, with the session and its
// grant. The CLI hashes SOUS_SESSION_TOKEN and reads that file. A token with no file is refused
// with outside_grant. The file goes when the program closes, and a worker that starts removes the
// files a crash left. The runs a session started come from their records, read at each check.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { SessionRef } from "../../src/protocol/calls.js";
import type { HomePaths } from "../../src/runs/home.js";
import { callerOf, clearSessionTokens, closeSessionToken, openSessionToken } from "../../src/runs/session-tokens.js";
import { deadPid } from "../helpers/process.js";
import { setup } from "./fixture.js";

const RUN = "run-a";
const LEAD: SessionRef = { scope: RUN, key: "lead", label: "lead" };
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A run record with the fields the reads need, written raw. */
function record(paths: HomePaths, projectDir: string, runId: string, extra: Record<string, unknown> = {}): void {
  const at = new Date().toISOString();
  writeFileSync(
    join(paths.records, `${runId}.json`),
    JSON.stringify({ runId, workflow: "one", file: join(projectDir, "one.js"), args: {}, place: "folder", cwd: projectDir, projectDir, priority: "user", origin: "cli", createdAt: at, ...extra }),
  );
}

/** Every file of the records folder that holds `text`. */
const holding = (paths: HomePaths, text: string) =>
  readdirSync(paths.records).filter((name) => name.includes(text) || (statSync(join(paths.records, name)).isFile() && readFileSync(join(paths.records, name), "utf8").includes(text)));

describe("a session's token file", () => {
  it("is named by the SHA-256 of the token, never holds the token, and only its owner reads it", () => {
    const { paths, projectDir } = setup();
    record(paths, projectDir, RUN);
    const token = openSessionToken(paths, RUN, LEAD);
    const [id, secret] = [token.slice(0, token.indexOf(".")), token.slice(token.indexOf(".") + 1)];
    assert.equal(id, RUN, "the token is the run's id, a dot, and a random part");
    assert.ok(secret.length >= 32, `the random part is long: ${secret}`);
    assert.notEqual(openSessionToken(paths, RUN, LEAD), token, "each session gets a token of its own");

    const named = readdirSync(paths.records).filter((name) => name.includes(sha256(token)));
    assert.equal(named.length, 1, `one file is named by the token's hash: ${readdirSync(paths.records).join(", ")}`);
    assert.ok(!named[0]!.endsWith(".json"), "the file is no run record");
    assert.deepEqual(holding(paths, secret), [], "no file of the records names or holds the token's random part");
    assert.equal(statSync(join(paths.records, named[0]!)).mode & 0o777, 0o600);
  });

  it("gives the CLI the session, its run and its default grant", () => {
    const { paths, projectDir } = setup();
    record(paths, projectDir, RUN);
    const token = openSessionToken(paths, RUN, LEAD);
    assert.deepEqual(callerOf(paths, token), { runId: RUN, session: LEAD, grant: { session: LEAD, children: [], say: [], stop: [], start: false, run: "any", runs: [] } });
  });

  it("lists in the grant the runs whose record says this session started them, read at each check", () => {
    const { paths, projectDir } = setup();
    record(paths, projectDir, RUN);
    const token = openSessionToken(paths, RUN, LEAD);
    record(paths, projectDir, "run-c", { startedByRun: RUN, startedBySession: LEAD });
    record(paths, projectDir, "run-d", { startedByRun: RUN, startedBySession: { scope: RUN, key: "reviewer", label: "reviewer" } });
    record(paths, projectDir, "run-e");
    assert.deepEqual(callerOf(paths, token).grant.runs, ["run-c"]);
    record(paths, projectDir, "run-f", { startedByRun: RUN, startedBySession: LEAD });
    assert.deepEqual(callerOf(paths, token).grant.runs.sort(), ["run-c", "run-f"]);
  });

  it("refuses with outside_grant a token with no file: never written, closed, or with no run id", () => {
    const { paths, projectDir } = setup();
    record(paths, projectDir, RUN);
    const token = openSessionToken(paths, RUN, LEAD);
    closeSessionToken(paths, token);
    assert.deepEqual(holding(paths, sha256(token)), [], "the file goes when the program closes");
    for (const dead of [token, `${RUN}.${"0".repeat(64)}`, "no-dot-here", "../run-a.x", ""]) {
      assert.throws(
        () => callerOf(paths, dead),
        (error: { code?: string }) => error.code === "outside_grant",
        `token ${JSON.stringify(dead)}`,
      );
    }
  });

  it("clears every token file a crash left in one run, as a worker that starts does, and leaves another run's", () => {
    const { paths, projectDir } = setup();
    record(paths, projectDir, RUN);
    record(paths, projectDir, "run-b");
    const left = { pid: deadPid() };
    const ours = [openSessionToken(paths, RUN, LEAD, left), openSessionToken(paths, RUN, { ...LEAD, key: "other", label: "other" }, left)];
    const theirs = openSessionToken(paths, "run-b", { scope: "run-b", key: "w", label: "w" }, left);
    clearSessionTokens(paths, RUN);
    for (const token of ours) assert.throws(() => callerOf(paths, token), (error: { code?: string }) => error.code === "outside_grant");
    assert.equal(callerOf(paths, theirs).runId, "run-b");
    assert.ok(readdirSync(paths.records).includes(`${RUN}.json`), "the run's record stays");
  });
});
