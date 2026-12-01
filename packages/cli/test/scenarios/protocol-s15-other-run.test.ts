// Scenario 15 of the engine protocol, one run cannot reach another. Run B's step holds its turn.
// Run A's step runs `sous tell <run B> --step worker "..."` and `sous show <run B>` in its shell, as
// a model's Bash call would, and writes what each printed and its exit code next to the fakes'
// log. Both commands exit 66 with outside_grant, and run B's session gets no message.
//
// The step's shell has the SOUS_SESSION_TOKEN its program got from sous, and the SOUS_HOME of the
// worker, so the commands reach the world's home as an agent's would.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readActions, readState } from "@sous-run/engine/testing";
import { cliFile } from "../../src/cli.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "../helpers/fake-world.js";

const HOLD = "Hold on until the test lets you go.";
const REACH = "Reach run B.";
const TELL = "stop what you do";

const script = (name: string, prompt: string, label: string, model: string) => `export const meta = { name: '${name}', description: 'One step' }
return await agent(${JSON.stringify(prompt)}, { label: '${label}', model: '${model}' })`;

/** The shell line that runs one sous command and keeps what it printed and its exit code. */
const kept = (dir: string, name: string, args: string[]) => {
  const quoted = [process.execPath, cliFile(), ...args].map((word) => `'${word.replaceAll("'", `'\\''`)}'`).join(" ");
  return `${quoted} > '${join(dir, `${name}.out`)}' 2>&1; echo $? > '${join(dir, `${name}.code`)}'`;
};

/** What one kept command gave: its exit code and the error of its JSON reply. */
function result(world: FakeWorld, name: string): { code: number; out: string; error?: { code?: string; message?: string; change?: string } } {
  const out = readFileSync(join(world.dir, `${name}.out`), "utf8");
  const code = Number(readFileSync(join(world.dir, `${name}.code`), "utf8").trim());
  let error: { code?: string; message?: string; change?: string } | undefined;
  try {
    error = (JSON.parse(out) as { error?: typeof error }).error;
  } catch {
    error = undefined;
  }
  return { code, out, error };
}

async function until(what: string, ok: () => boolean, world: FakeWorld): Promise<void> {
  for (let i = 0; i < 1200; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${what} never happened:\n${JSON.stringify(world.log(), null, 2)}`);
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`one run's step on the fake ${program} and another run`, () => {
    it("cannot tell the other run's step or read the other run: both exit 66 with outside_grant", async (t) => {
      const world = fakeWorld(t, { rules: [{ match: `^${HOLD}`, tool: "echo working", hold: "release-b", answer: "Held." }] });
      world.workflow("b", script("b", HOLD, "worker", model));
      world.workflow("a", script("a", REACH, "reacher", model));

      const startedB = await world.sous("run", "b", "--json");
      assert.equal(startedB.code, 0, `${startedB.stdout}\n${startedB.stderr}`);
      const runB = (JSON.parse(startedB.stdout) as { runId: string }).runId;
      await until("run B's step to hold its turn", () => world.log().some((line) => line.prompt === HOLD), world);

      const rules: FakeRule[] = [
        { match: `^${HOLD}`, tool: "echo working", hold: "release-b", answer: "Held." },
        { match: `^${REACH}`, run: `${kept(world.dir, "tell", ["tell", runB, "--step", "worker", TELL, "--json"])}; ${kept(world.dir, "show", ["show", runB, "--json"])}`, answer: "Tried." },
      ];
      world.rules(rules);
      const startedA = await world.sous("run", "a", "--json");
      assert.equal(startedA.code, 0, `${startedA.stdout}\n${startedA.stderr}`);
      const runA = (JSON.parse(startedA.stdout) as { runId: string }).runId;
      const endA = await world.sous("wait", runA, "--timeout", "120", "--json");
      assert.equal(endA.code, 0, `${endA.stdout}\n${endA.stderr}`);
      assert.ok(existsSync(join(world.dir, "show.code")), `run A's step ran both commands:\n${JSON.stringify(world.log(), null, 2)}`);

      for (const name of ["tell", "show"]) {
        const got = result(world, name);
        assert.equal(got.code, 66, `sous ${name} from run A's step:\n${got.out}`);
        assert.equal(got.error?.code, "outside_grant", got.out);
        assert.ok(got.error?.message?.includes(runA), `the refusal names the run the session may reach:\n${got.out}`);
        assert.ok(got.error?.change, `the refusal says what to do instead:\n${got.out}`);
      }

      // Run B's session got no message, and no tell was recorded.
      assert.deepEqual(
        world.log().filter((line) => line.steer && line.steer.text.includes(TELL)),
        [],
        "no message reached run B's session",
      );
      assert.deepEqual(readActions(world.paths, { runId: runB, act: "tell" }), [], "no tell is recorded on run B");

      writeFileSync(join(world.dir, "release-b"), "");
      const endB = await world.sous("wait", runB, "--timeout", "120", "--json");
      assert.equal(endB.code, 0, `${endB.stdout}\n${endB.stderr}`);
      assert.equal(readState(world.paths, runB)?.status, "completed");
    });
  });
}
