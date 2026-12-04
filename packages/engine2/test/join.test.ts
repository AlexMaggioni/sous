// sous2 join: the person takes a member's session in the terminal, and the member goes on after.
// Story 10 in docs/features/teams/DESIGN.md.

import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { alive, handoff, processes, runOf, start, thread, world } from "./helpers/world.js";

const CONTINUE_TASK = "Continue the task.";

test("story 10: sous2 join ends the running turn, opens the session in the terminal, and the member goes on after", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser as importer2.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const first = w.turns()[0]!;

  const joined = await w.sous2With({ env: { FAKE_PERSON: "Rename the module to importer2." } }, "join", id, "agent");
  assert.equal(joined.code, 0, joined.stdout + joined.stderr);
  const byHand = w.log().filter((line) => line.byHand === true);
  assert.equal(byHand.length, 1, "the person had the session once");
  assert.equal(byHand[0]!.sessionId, first.sessionId);
  assert.equal(realpathSync(byHand[0]!.cwd!), realpathSync(join(w.home, "worktrees", id)));
  assert.equal(alive(first.pid!), false, "the program of the cut turn had ended before the person came in");

  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser as importer2.");
  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, CONTINUE_TASK);
  assert.equal(turns[1]!.sessionId, first.sessionId);
  const logged = w.log();
  assert.ok(logged.indexOf(logged.find((line) => line.byHand === true)!) < logged.findIndex((line) => line.prompt === CONTINUE_TASK), "the turn came after the person left");
});

test("a message that arrives while the person holds a session waits until the person leaves", async (t) => {
  const w = world(t, [
    { match: "^Name the module\\.$", calls: [handoff("What should the module be called?", "person")], answer: "Asked." },
    { match: "Call it importer2\\.$", calls: [handoff("The module is importer2.")], answer: "Done." },
  ]);
  const id = await start(w, "Name the module.");
  assert.equal((await w.sous2("wait", id)).code, 3);
  const session = w.turns()[0]!.sessionId;

  const joining = w.sous2With({ env: { FAKE_PERSON: "Let me look first.", FAKE_PERSON_WAIT: "person-done" } }, "join", id, "agent");
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "person-done.in")));
  const told = await w.sous2("tell", id, "Call it importer2.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(w.turns().length, 1, "no turn starts while the person holds the session");

  writeFileSync(join(w.dir, "person-done"), "");
  const joined = await joining;
  assert.equal(joined.code, 0, joined.stdout + joined.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The module is importer2.");
  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.sessionId, session);
  assert.equal(turns[1]!.texts?.at(-1) ?? turns[1]!.prompt, "Call it importer2.");
  assert.deepEqual(
    thread(w, id).map(([, from, to, text]) => [from, to, text]),
    [
      ["person", "agent", "Name the module."],
      ["agent", "person", "What should the module be called?"],
      ["person", "agent", "Call it importer2."],
      ["agent", "done", "The module is importer2."],
    ],
  );
});

test("sous2 join refuses a member with no session and a run that ended", async (t) => {
  const w = world(t, [{ match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." }]);
  const id = await start(w, "Say hello.");
  assert.equal((await w.sous2("wait", id)).code, 0);
  const ended = await w.sous2("join", id, "agent");
  assert.equal(ended.code, 1, ended.stdout + ended.stderr);
  assert.match(ended.stderr, /done|ended/);
  const unknown = await w.sous2("join", id, "ghost");
  assert.equal(unknown.code, 2, unknown.stdout + unknown.stderr);
  assert.match(unknown.stderr, /ghost/);
  assert.equal(w.log().filter((line) => line.byHand === true).length, 0);
});

test("a join that gets SIGTERM ends the program it opened, lets go of the session, and the member goes on", async (t) => {
  const w = world(t, [
    { match: "^Name the module\\.$", calls: [handoff("What should the module be called?", "person")], answer: "Asked." },
    { match: "^Continue the task\\.$", calls: [handoff("The module is importer2.")], answer: "Done." },
  ]);
  const id = await start(w, "Name the module.");
  assert.equal((await w.sous2("wait", id)).code, 3);
  const session = w.turns()[0]!.sessionId;

  const joining = w.sous2With({ env: { FAKE_PERSON: "Let me look first.", FAKE_PERSON_WAIT: "never-made" } }, "join", id, "agent");
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "never-made.in")));
  // The fake writes its process id in the file it makes when the person is in.
  const program = Number(readFileSync(join(w.dir, "never-made.in"), "utf8"));
  const joiner = processes((command) => command.includes(`join ${id} agent`));
  assert.equal(joiner.length, 1, "sous2 join runs");
  process.kill(joiner[0]!, "SIGTERM");
  const joined = await joining;
  assert.equal(joined.code, 143, joined.stdout + joined.stderr);
  assert.equal(alive(program), false, "the program the person had ended with sous2 join");
  assert.equal(readMembers(runOf(w, id)).agent?.hold, undefined);

  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The module is importer2.");
  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, CONTINUE_TASK);
  assert.equal(turns[1]!.sessionId, session);
});
