// Scenario 20, a room that is cut off. A room of three talks in "together" rounds, after one send
// with `in` that put a message in the room. Each member speaks for three rounds. The fakes hold
// c's turn of round 2 open, and the test kills the run's worker once a and b have answered round 2
// and c's turn has reached its program. `sous resume` replays every turn that has a journal row
// without asking its program again, runs the rest, and ends with the transcript of the same run
// with no kill.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeLine, type FakeRule, type FakeWorld } from "../helpers/fake-world.js";
import { says } from "../helpers/room-calls.js";
import { killWorker } from "../helpers/worker.js";

const MEMBERS = ["a", "b", "c"];
const BRIEF = "Read the brief, then tell the room what it says.";
const RELEASE = "release-c2";

/** Each member says "<label> says <round>" to all in each round, and reports done in round 3. The send with
 *  `in` puts the brief's message in the room. c's turn of round 2 holds until RELEASE exists. */
const RULES: FakeRule[] = [
  { match: "Read the brief", ...says([["all", "The brief asks for a name."]], false) },
  ...MEMBERS.flatMap((label) =>
    [1, 2, 3].map((round) => ({
      system: `Task label: ${label}\\b`,
      match: `^Round ${round}\\.`,
      ...(label === "c" && round === 2 ? { hold: RELEASE } : {}),
      ...says([["all", `${label} says ${round}`]], round === 3),
    })),
  ),
];

const WORKFLOW = `export const meta = { name: 'cut', description: 'A room of three cut off in its second round' }
const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'codex/gpt-fake' })
const c = session({ label: 'c', model: 'claude/haiku' })
const r = room({ name: 'cut', goal: 'Agree on a name.', members: [a, b, c], turns: 'together', maxRounds: 3 })
await a.send(${JSON.stringify(BRIEF)}, { in: r })
const talk = await r.talk()
return { ended: talk.ended, rounds: talk.rounds, transcript: talk.transcript }`;

interface Talk {
  ended: string;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

/** The member a fake's turn line belongs to, from its system text. */
const labelOf = (line: FakeLine): string | undefined => /Task label: (\w+)/.exec(line.system ?? "")?.[1];

/** The note of a fake's turn line: the first of its texts. */
const noteOf = (line: FakeLine): string | undefined => (Array.isArray(line.texts) ? String(line.texts[0]) : undefined);

/** A room turn as "<label> <round>", from its note, or "<label> in" for the send with `in`. */
const turnOf = (label: string | undefined, note: string | undefined): string => `${label} ${/^Round (\d+)\./.exec(note ?? "")?.[1] ?? "in"}`;

/** The fakes' turns: the log lines that carry a prompt. */
const turns = (lines: FakeLine[]) => lines.filter((line) => line.prompt !== undefined);

/** Run the workflow to its end, with no kill, and give its talk. */
async function unbroken(world: FakeWorld): Promise<Talk> {
  writeFileSync(join(world.dir, RELEASE), "");
  const run = await world.sous("run", "cut", "--wait", "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  return (JSON.parse(run.stdout) as { result: Talk }).result;
}

describe("a room cut off in its second round", () => {
  it("resumes with the transcript of a run with no kill, and asks no journaled turn again", async (t) => {
    const whole = fakeWorld(t, { rules: RULES });
    whole.workflow("cut", WORKFLOW);
    const expected = await unbroken(whole);
    assert.equal(expected.rounds, 3);

    const world = fakeWorld(t, { rules: RULES });
    world.workflow("cut", WORKFLOW);
    const started = await world.sous("run", "cut", "--json");
    assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
    const runId = (JSON.parse(started.stdout) as { runId: string }).runId;

    // Wait until a and b have answered round 2 and c's turn of round 2 has started. A fake that
    // calls tools writes its log line only after its calls, which come after the hold, so the run's
    // record shows the cut point: c's agent entry for its second room turn is running.
    const rows = () => (readState(world.paths, runId)?.journal ?? []).map((row) => turnOf(row.call?.label, row.note));
    const cRunning = () =>
      (readState(world.paths, runId)?.agents ?? []).some((agent) => agent.label === "c" && agent.prompt === "You have new messages." && agent.status === "running");
    let reached = false;
    for (let i = 0; i < 1200 && !reached; i++) {
      reached = rows().includes("a 2") && rows().includes("b 2") && cRunning();
      if (!reached) await new Promise((r) => setTimeout(r, 50));
    }
    const journaled = rows();
    assert.ok(reached, `a and b answered round 2 and c's turn of round 2 is running:\n${journaled.join("\n")}`);
    assert.ok(!journaled.includes("c 2"), "c's turn of round 2 has no journal row");
    await killWorker(world, runId);
    const before = turns(world.log()).length;

    writeFileSync(join(world.dir, RELEASE), "");
    const resumed = await world.sous("resume", runId, "--wait", "--json");
    assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
    const talk = (JSON.parse(resumed.stdout) as { result: Talk }).result;
    assert.deepEqual(talk, expected, "the resumed talk equals the talk with no kill");

    // The programs were asked again only for the turns with no journal row: c's cut-off turn of
    // round 2, which goes on in its session, and round 3.
    const asked = turns(world.log()).slice(before).map((line) => turnOf(labelOf(line), noteOf(line)));
    const all = turns(whole.log()).map((line) => turnOf(labelOf(line), noteOf(line)));
    assert.deepEqual(asked.filter((turn) => journaled.includes(turn)), [], "no journaled turn reached its program again");
    assert.deepEqual([...asked].sort(), all.filter((turn) => !journaled.includes(turn)).sort(), "every other turn ran once after the resume");
  });
});
