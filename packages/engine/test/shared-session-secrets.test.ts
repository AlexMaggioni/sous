// Two steps that share a session take turns in one session, and each turn gets the secrets its own
// step lists, read when the turn starts (triggers design 8.4). The worker keeps a program open
// between turns, so a turn whose secrets differ from the kept program's must not run in it.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { handoff, world } from "./helpers/world.js";

/** The variables of `env`'s output, by name. */
const parsedEnv = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

for (const harness of ["claude", "codex"] as const) {
  test(`on ${harness}, two steps that share a session each get their own secrets, not the other's`, async (t) => {
    const w = world(t);
    const seen = (step: string) => join(w.dir, `${step}-env.txt`);
    w.rules([
      { match: "Step a\\.$", calls: [handoff("A done.")], run: `env > '${seen("a")}'` },
      { match: "Step b\\.$", calls: [handoff("B done.")], run: `env > '${seen("b")}'` },
    ]);
    writeFileSync(w.home.secrets, "SHARED_SA=value-a\nSHARED_SB=value-b\n");
    const steps = [
      agent("a", "Step a.", { session: "shared", harness, exits: [exit("next", "b")], settings: { secrets: ["SHARED_SA"] } }),
      agent("b", "Step b.", { session: "shared", harness, settings: { secrets: ["SHARED_SB"] } }),
    ];
    const { id } = startRun(w.home, plan("p", steps), { project: w.projectDir, place: "folder" });
    assert.equal(await w.settled(id), "done");
    const pick = (env: Record<string, string>) => ({ SHARED_SA: env.SHARED_SA, SHARED_SB: env.SHARED_SB });
    assert.deepEqual(pick(parsedEnv(readFileSync(seen("a"), "utf8"))), { SHARED_SA: "value-a", SHARED_SB: undefined });
    assert.deepEqual(pick(parsedEnv(readFileSync(seen("b"), "utf8"))), { SHARED_SA: undefined, SHARED_SB: "value-b" });
  });
}
