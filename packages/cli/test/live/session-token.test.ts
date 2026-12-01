// The per-session CLI token on a real Claude Code step. A first run, with one script step and no
// agent, ends. A second run's agent step runs two sous commands with its Bash tool: a show of its
// own run, which the token's run names, and a show of the first run. The first exits 0. The second
// exits 66 with outside_grant, since a session reaches only its own run and the runs it started.
// When the run ends, its records hold no token file.
//
// It is off by default. It needs Claude Code and your own login, so run it from packages/cli
// without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/session-token.test.ts
//
// Claude Code runs on haiku at low effort. The home is a new temporary folder.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { liveWorld, turnLine, turnsOf } from "../helpers/live-run.js";

const ON = process.env.SOUS_LIVE_PROTOCOL === "1";
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The built sous command, the cli package's bin. */
const SOUS = join(PACKAGE, (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { bin: { sous: string } }).bin.sous);

const FIRST = `export const meta = { name: 'first', description: 'One script step', place: 'none' }
return (await sh('echo first', { label: 'echo' })).stdout`;

/** The second run's workflow: one agent step that runs the two commands, each into its own files. */
const second = (other: string) => {
  const sous = `node '${SOUS}'`;
  const command = [
    `${sous} show "\${SOUS_SESSION_TOKEN%%.*}" --json > own.json 2>&1; echo $? > own.code`,
    `${sous} show ${other} --json > other.json 2>&1; echo $? > other.code`,
  ].join("; ");
  const prompt = `Run this exact shell command once with your Bash tool, with no change, then reply with the word done:\n\n${command}`;
  return `export const meta = { name: 'second', description: 'A step that runs sous', place: 'folder' }
return await agent(${JSON.stringify(prompt)}, { label: 'caller', model: 'claude/haiku', effort: 'low' })`;
};

describe("the session token on a real step", { skip: ON ? false : "set SOUS_LIVE_PROTOCOL=1 to run it, on your own login" }, () => {
  test("a Claude Code step reads its own run, is refused another run with 66 and outside_grant, and leaves no token file", { timeout: 600_000 }, async (t) => {
    const world = liveWorld(t, "session-token");
    world.write(".sous/workflows/first.js", FIRST);
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    const first = await world.sous("run", "first", "--wait", "--json");
    assert.equal(first.code, 0, `${first.stdout}\n${first.stderr}`);
    const other = (JSON.parse(first.stdout) as { runId: string }).runId;

    world.write(".sous/workflows/second.js", second(other));
    const run = await world.sous("run", "second", "--wait", "--json");
    const runId = (JSON.parse(run.stdout) as { runId: string }).runId;
    const state = readState(world.paths, runId);
    for (const turn of state ? turnsOf(state, "caller") : []) t.diagnostic(turnLine(turn));
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);

    const read = (name: string) => (existsSync(join(world.project, name)) ? readFileSync(join(world.project, name), "utf8").trim() : `(no ${name})`);
    t.diagnostic(`own run: exit ${read("own.code")}, ${read("own.json").slice(0, 160)}`);
    t.diagnostic(`other run: exit ${read("other.code")}, ${read("other.json")}`);
    assert.equal(read("own.code"), "0", read("own.json"));
    assert.equal((JSON.parse(read("own.json")) as { runId?: string }).runId, runId);
    assert.equal(read("other.code"), "66", read("other.json"));
    const error = (JSON.parse(read("other.json")) as { error?: { code: string; message: string; change: string } }).error;
    assert.equal(error?.code, "outside_grant", read("other.json"));
    assert.ok(error.message.includes(runId), `the refusal names the step's own run: ${error.message}`);

    assert.deepEqual(
      readdirSync(world.paths.records).filter((name) => name.includes(".session-")),
      [],
      "no token file is left once the run ended",
    );
    assert.equal(listRecords(world.paths).length, 2);
  });
});
