// The owner's example: an hourly hands-off triager whose turn starts two bugfix runs and hands to
// done. The bugfix runs go on for hours, and they never stop the next triager. Only the triager's
// own last run does, while it runs. A schedule whose last run waits for the person skips too.
//
// Each round is sous _round --at, a later time than the one sous schedule on wrote. The world runs
// in Tokyo time, which has whole hours, so the top of each hour is known.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { shownStatus } from "../src/show.js";
import { entries, HOUR, nextStep, roundAt, tokyo, turnOn } from "./helpers/schedules.js";
import { handoff, recordOf, type World } from "./helpers/world.js";

const iso = (ms: number) => new Date(ms).toISOString();
const statusOf = (w: World, id: string) => shownStatus(recordOf(w, id));

/** A workflow in the project's folder, run each hour, with `on` after its schedule, one member and `brief`. */
function flow(member: string, brief: string, ...on: string[]): string {
  return ["---", "place: folder", "on:", '  schedule: "0 * * * *"', ...on, "team:", `  ${member}:`, "    to: [done]", "---", brief, ""].join("\n");
}

test("the triager's bugfix runs never stop the next triager, and only its own last run does while it runs", async (t) => {
  const w = tokyo(t);
  const started = join(w.dir, "bugfix-ids.txt");
  const bugfixRule = { match: "Fix the bug", hold: "release" };
  w.rules([{ match: "Triage the issues", run: `sous run bugfix >> ${JSON.stringify(started)} && sous run bugfix >> ${JSON.stringify(started)}`, calls: [handoff("Started two fixes.", "done")], answer: "Done." }, bugfixRule]);
  w.workflow("triager", flow("triager", "Triage the issues.", "  hands_off: true"));
  w.workflow("bugfix", ["---", "place: folder", "team:", "  fixer:", "    to: [done]", "---", "Fix the bug.", ""].join("\n"));
  const handled = await turnOn(w, "triager");
  const hour1 = nextStep(handled, HOUR);

  const first = await roundAt(w, hour1);
  assert.equal(first.length, 1, `one triager fired: ${first.join(", ")}`);
  const waited = await w.sousWith({ timeoutMs: 45_000 }, "wait", first[0]!, "--timeout", "30");
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  assert.equal(statusOf(w, first[0]!), "done");
  await w.until("the two bugfix ids", () => existsSync(started) && readFileSync(started, "utf8").trim().split("\n").length === 2);
  const bugfixes = readFileSync(started, "utf8").trim().split("\n");
  assert.deepEqual(bugfixes.map((id) => statusOf(w, id)), ["running", "running"]);

  // The next triager's turn holds, so the triager itself is still running at hour 3.
  w.rules([{ match: "Triage the issues", hold: "release-triager" }, bugfixRule]);
  const second = await roundAt(w, hour1 + HOUR);
  assert.equal(second.length, 1, `a new triager fired at hour 2: ${second.join(", ")}`);
  assert.notEqual(second[0], first[0]);
  assert.deepEqual(bugfixes.map((id) => statusOf(w, id)), ["running", "running"]);
  assert.equal(statusOf(w, second[0]!), "running");

  const hour3 = hour1 + 2 * HOUR;
  assert.deepEqual(await roundAt(w, hour3), [], "nothing fires at hour 3");
  const skips = entries(w)[0]!.skips ?? [];
  assert.equal(skips.length, 1, JSON.stringify(skips));
  assert.equal(skips[0]!.minute, iso(hour3));
  assert.equal(skips[0]!.reason, `Its last run ${second[0]} is running.`);
});

test("a schedule whose last run waits for the person skips its next minute", async (t) => {
  const w = tokyo(t);
  w.rules([{ match: "Pick a label", calls: [handoff("Which label do you want?", "person")], answer: "Asked." }]);
  w.workflow("asker", flow("asker", "Pick a label."));
  const handled = await turnOn(w, "asker");
  const hour1 = nextStep(handled, HOUR);

  const first = await roundAt(w, hour1);
  assert.equal(first.length, 1, `one run fired: ${first.join(", ")}`);
  const waited = await w.sousWith({ timeoutMs: 45_000 }, "wait", first[0]!, "--timeout", "30");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.equal(statusOf(w, first[0]!), "waiting");

  const hour2 = hour1 + HOUR;
  assert.deepEqual(await roundAt(w, hour2), [], "nothing fires while the last run waits");
  const skips = entries(w)[0]!.skips ?? [];
  assert.equal(skips.length, 1, JSON.stringify(skips));
  assert.equal(skips[0]!.minute, iso(hour2));
  assert.equal(skips[0]!.reason, `Its last run ${first[0]} is waiting for you.`);
});
