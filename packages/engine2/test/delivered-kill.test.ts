// A worker killed while it saves the session that holds a member's first message. The message
// stays unread, so after sous2 resume the member gets it in its new session.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { test } from "node:test";
import { readMembers, readMessages, type RunPaths } from "../src/store.js";
import { alive, handoff, recordOf, runOf, start, world } from "./helpers/world.js";

/** True when process `pid` has held the run's lock for a second: it is stuck inside a change. */
function stuck(run: RunPaths, pid: number): boolean {
  try {
    // The lock starts with its process id.
    return Number.parseInt(readFileSync(run.lock, "utf8"), 10) === pid && Date.now() - statSync(run.lock).mtimeMs > 1000;
  } catch {
    return false;
  }
}

test("a worker killed while it saves a member's first session leaves the message unread, and after sous2 resume the member gets it", async (t) => {
  const w = world(t, [
    { system: "You implement", match: "^Port the parser\\.$", calls: [handoff("Ready for review.")], answer: "Done." },
    // The wait before the turn's init leaves time to block the save that comes once the program has the prompt.
    { system: "You review", match: "Ready for review\\.", initDelayMs: 2000, calls: [handoff("Approved.")], answer: "Done." },
    { system: "You review", calls: [handoff("Approved.")], answer: "Done." },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  const id = await start(w, "--team", "implementer,reviewer", "Port the parser.");
  const run = runOf(w, id);
  const worker = recordOf(w, id).pid!;
  await w.until("the reviewer's turn to start", () => readMembers(run).reviewer?.running === true);
  // The worker writes members.json through this file and then renames it. A named pipe blocks the
  // write until a reader opens it, so the worker stops inside the save, holding the run's lock.
  const pipe = `${run.members}.${worker}.tmp`;
  execFileSync("mkfifo", [pipe]);
  t.after(() => rmSync(pipe, { force: true }));
  await w.until("the worker to be stuck in a save", () => stuck(run, worker), 15_000);
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  rmSync(pipe);

  const review = readMessages(run).find((m) => m.text === "Ready for review.");
  assert.ok(review, "the implementer handed off");
  assert.notEqual(review.read, true, "the message counts as read, but no saved session holds it");
  assert.equal(readMembers(run).reviewer?.sessionId, undefined);

  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stderr);
  const ended = await w.sous2("wait", id, "--json");
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal((JSON.parse(ended.stdout) as { result?: string }).result, "Approved.");
  // The killed turn's handoff found no worker. The turn whose handoff went through had the message
  // as its prompt, the last of its texts after the brief's note.
  const reviews = w.turns().filter((line) => /You review/.test(line.system ?? ""));
  const handed = reviews.filter((line) => line.calls?.some((call) => call.tool === "handoff" && call.reply?.text !== undefined && call.reply.isError !== true));
  assert.deepEqual(
    handed.map((line) => line.texts?.at(-1) ?? line.prompt),
    ["Ready for review."],
  );
  assert.equal(readMessages(run).find((m) => m.seq === review.seq)?.read, true);
});
