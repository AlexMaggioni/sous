// The textkit scout on the fake programs (gate 13). A copy of textkit, made by setup-textkit.sh,
// holds ticket.md and scout.md. The scout's fake turn runs a shell loop, as a model's Bash call
// would: for each ticket whose line says Status: Todo, it changes the line to Status: In progress
// with sed, then starts a ticket run with the file's text. Then it hands off to done.
//
// The fake turn's shell runs with the turn's environment, so SOUS_MEMBER is set and the scout's
// sous: line applies to its sous run. The world runs the built cli, and its bin folder, whose sous
// runs that cli, comes first on the PATH the run gets. The world runs in Tokyo time, which has
// whole hours, so the top of each hour is known. The scout runs at the top of each hour.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../src/home.js";
import { listRuns } from "../src/store.js";
import { entries, HOUR, MINUTE, nextStep, ok, roundAt } from "./helpers/schedules.js";
import { handoff, recordOf, world, type World } from "./helpers/world.js";

const EXAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../examples");

/** The ids of the ticket runs in the world's home. */
const ticketRuns = (w: World) => listRuns(homePaths(w.home)).filter((id) => recordOf(w, id).workflow?.name === "ticket");

/** A ticket's text as the shell's "$(cat <file>)" gives it: the file without its last newlines. */
const asCat = (file: string) => readFileSync(file, "utf8").replace(/\n+$/, "");

/** Waits for the run to end with sous wait, and fails the test unless it ended done. */
async function waitDone(w: World, id: string): Promise<void> {
  const waited = await w.sousWith({ timeoutMs: 60_000 }, "wait", id, "--timeout", "45");
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  assert.equal(recordOf(w, id).status, "done");
}

test("a scheduled scout claims the two Todo tickets of textkit and starts a ticket run for each, and its next round starts none", async (t) => {
  const w = world(t, [], { built: true });
  w.env.TZ = "Asia/Tokyo";
  w.env.PATH = `${join(w.dir, "bin")}${delimiter}${process.env.PATH ?? ""}`;
  const textkit = join(w.dir, "textkit");
  execFileSync(join(EXAMPLES, "setup-textkit.sh"), [textkit], { stdio: "ignore" });
  const tickets = join(textkit, "tickets");

  // What the scout's sous run calls print on stderr, so a failure can say why.
  const errors = join(w.dir, "scout-errors.txt");
  const loop = [
    "for f in tickets/*.md; do",
    "  grep -q '^Status: Todo$' \"$f\" || continue",
    "  sed -i.bak 's/^Status: Todo$/Status: In progress/' \"$f\" && rm \"$f.bak\"",
    `  sous run ticket --ticket "$(cat "$f")" 2>> ${JSON.stringify(errors)}`,
    "done",
  ].join("\n");
  w.rules([
    { system: "^You are scout,", run: loop, calls: [handoff("Started a ticket run for each Todo ticket.", "done")], answer: "Done." },
    // A ticket run's first member holds its turn, so the ticket runs go on while the scout runs again.
    { match: "Implement this ticket", hold: "release" },
  ]);
  const said = () => (existsSync(errors) ? readFileSync(errors, "utf8") : "");

  ok(await w.sousWith({ cwd: textkit }, "schedule", "on", "scout"));
  const entry = entries(w).find((e) => e.workflow === "scout");
  assert.ok(entry, "schedule-state.json has an entry for scout");
  const hour1 = nextStep(Date.parse(entry.handled), HOUR);

  const first = await roundAt(w, hour1 + MINUTE);
  assert.equal(first.length, 1, `one scout fired: ${first.join(", ")}`);
  await waitDone(w, first[0]!);

  const runs = ticketRuns(w);
  assert.equal(runs.length, 2, `two ticket runs started: ${runs.join(", ")}\n${said()}`);
  assert.deepEqual(runs.map((id) => recordOf(w, id).inputs.ticket).sort(), [asCat(join(tickets, "TK-1.md")), asCat(join(tickets, "TK-2.md"))].sort());
  assert.match(readFileSync(join(tickets, "TK-1.md"), "utf8"), /^Status: In progress$/m);
  assert.match(readFileSync(join(tickets, "TK-2.md"), "utf8"), /^Status: In progress$/m);
  assert.match(readFileSync(join(tickets, "TK-3.md"), "utf8"), /^Status: Backlog$/m);
  assert.ok(recordOf(w, first[0]!).schedule, "the scout's run has the schedule's mark");

  const second = await roundAt(w, hour1 + HOUR);
  assert.equal(second.length, 1, `the next scout fired, since the ticket runs never hold it back: ${second.join(", ")}`);
  assert.notEqual(second[0], first[0]);
  await waitDone(w, second[0]!);
  assert.deepEqual(ticketRuns(w).sort(), runs.sort(), "no new ticket run started");
});
