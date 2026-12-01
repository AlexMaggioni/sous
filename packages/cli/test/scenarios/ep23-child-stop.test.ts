// Scenario 23 of the engine protocol, a child run stops with its parent. The lead session's first
// turn runs `sous run slow --json` in its shell, as a model's Bash call would, and its second turn
// holds. The child run's one step holds too. The person runs `sous stop <parent run>`: both runs
// end stopped, and `sous show <parent run>` lists the child run with the session that started it.
//
// The step's shell has the SOUS_SESSION_TOKEN its program got from sous, and the SOUS_HOME of the
// worker, so its `sous run` reaches the world's home as an agent's would.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readActions, readState } from "@sous-run/engine/testing";
import { cliFile } from "../../src/cli.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "../helpers/fake-world.js";

const START = "Start the slow workflow as a child run.";
const HOLD = "Hold on until the test lets you go.";
const SLOW = "Work slowly until the test lets you go.";

const parentScript = (model: string) => `export const meta = { name: 'parent', description: 'A lead that starts a child run' }
const lead = session({ label: 'lead', model: '${model}' })
await lead.send(${JSON.stringify(START)})
return await lead.send(${JSON.stringify(HOLD)})`;

const slowScript = (model: string) => `export const meta = { name: 'slow', description: 'One step that holds' }
return await agent(${JSON.stringify(SLOW)}, { label: 'worker', model: '${model}' })`;

/** The shell line that runs one sous command and keeps what it printed and its exit code. */
const kept = (dir: string, name: string, args: string[]) => {
  const quoted = [process.execPath, cliFile(), ...args].map((word) => `'${word.replaceAll("'", `'\\''`)}'`).join(" ");
  return `${quoted} > '${join(dir, `${name}.out`)}' 2>&1; echo $? > '${join(dir, `${name}.code`)}'`;
};

async function until(what: string, ok: () => boolean, world: FakeWorld): Promise<void> {
  for (let i = 0; i < 600; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${what} never happened:\n${JSON.stringify(world.log(), null, 2)}`);
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`a child run that a step on the fake ${program} starts`, () => {
    it("stops with its parent run, and sous show on the parent lists it with the session that started it", async (t) => {
      const world = fakeWorld(t);
      // The two holds wait for one file, which the test writes only when it ends.
      const rules: FakeRule[] = [
        { match: `^${START}`, run: kept(world.dir, "child", ["run", "slow", "--json", "--project", world.projectDir]), answer: "Started." },
        { match: `^${HOLD}`, tool: "echo working", hold: "release", answer: "Done." },
        { match: `^${SLOW}`, tool: "echo working", hold: "release", answer: "Done." },
      ];
      world.rules(rules);
      t.after(() => writeFileSync(join(world.dir, "release"), ""));
      world.workflow("parent", parentScript(model));
      world.workflow("slow", slowScript(model));
      // A step starts only a workflow the person approved.
      const approved = await world.sous("workflows", "approve", "slow", "--by", "person", "--json");
      assert.equal(approved.code, 0, `${approved.stdout}\n${approved.stderr}`);

      const started = await world.sous("run", "parent", "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const parent = (JSON.parse(started.stdout) as { runId: string }).runId;

      await until("the lead's sous run to end", () => existsSync(join(world.dir, "child.code")), world);
      const childOut = readFileSync(join(world.dir, "child.out"), "utf8");
      assert.equal(readFileSync(join(world.dir, "child.code"), "utf8").trim(), "0", `sous run from the lead's shell:\n${childOut}`);
      const child = (JSON.parse(childOut) as { runId: string }).runId;
      await until("the lead's second turn and the child's step to hold", () => [HOLD, SLOW].every((prompt) => world.log().some((line) => line.prompt === prompt)), world);

      const stopped = await world.sous("stop", parent, "--json");
      assert.equal(stopped.code, 0, `${stopped.stdout}\n${stopped.stderr}`);
      const reply = JSON.parse(stopped.stdout) as { childRuns?: Array<{ runId: string }> };
      assert.deepEqual(
        reply.childRuns?.map((run) => run.runId),
        [child],
        `the stop names the child run it stops:\n${stopped.stdout}`,
      );

      for (const runId of [parent, child]) {
        await until(`${runId} to end stopped`, () => readState(world.paths, runId)?.status === "aborted", world);
        const shown = await world.sous("show", runId, "--json");
        assert.equal((JSON.parse(shown.stdout) as { status?: string }).status, "stopped", shown.stdout);
      }
      // The person's one stop is recorded on each run.
      for (const runId of [parent, child]) assert.equal(readActions(world.paths, { runId, act: "stop" }).length, 1, `one stop on ${runId}`);

      const shown = await world.sous("show", parent, "--json");
      assert.equal(shown.code, 0, `${shown.stdout}\n${shown.stderr}`);
      const detail = JSON.parse(shown.stdout) as { childRuns?: unknown };
      assert.deepEqual(detail.childRuns, [{ runId: child, workflow: "slow", status: "stopped", word: "stopped", startedBySession: { scope: parent, key: "lead", label: "lead" } }]);

      const full = await world.sous("show", parent, "--full", "--json");
      assert.deepEqual((JSON.parse(full.stdout) as { childRuns?: unknown }).childRuns, detail.childRuns, "--full lists the child runs too");

      const plain = await world.sous("show", parent);
      assert.equal(plain.code, 0, `${plain.stdout}\n${plain.stderr}`);
      assert.ok(plain.stdout.split("\n").includes(`child run ${child}  slow  stopped  started by lead`), `the plain show lists the child run:\n${plain.stdout}`);
    });
  });
}
