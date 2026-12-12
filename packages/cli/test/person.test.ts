// The user stories of step 2 where the person answers: 5, 6, 7 and 11 in
// docs/features/teams/DESIGN.md, and --overseer. Each runs the real sous command against the fake
// programs and checks what a person would see.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages, readThread } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, start, thread, world, type World } from "./helpers/world.js";

const NOBODY = "Nobody is available. Decide yourself, write what you assumed in the notes, and go on.";

/** A workflow whose writer must get the person's approval before it sends. */
const NEWSLETTER = [
  "---",
  "team:",
  "  writer:",
  "    to:",
  "      person: { approval: true }",
  '      done: { run: "cat > sent.txt; echo sent" }',
  "---",
  "Write this week's newsletter.",
  "",
].join("\n");

/** The text the user message of each request in a Claude session held, in order. */
function sessionTexts(w: World, sessionId: string): string[] {
  return readFileSync(join(w.dir, "claude-sessions", sessionId), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { text: string }).text);
}

test("story 5: an agent asks the person, sous tell answers, and the agent goes on in the same session with the answer as its prompt", async (t) => {
  const w = world(t, [
    { match: "^Pick the date format\\.$", calls: [handoff("Which date format do you want, ISO or US?", "person")], answer: "Asked." },
    { match: "Use ISO\\.$", calls: [handoff("Dates are ISO now.")], answer: "Done." },
    { match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." },
  ]);
  const id = await start(w, "Pick the date format.");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);

  // A newer run that ends. The list still shows first the run that waits for the person.
  const other = await runToEnd(w, "Say hello.");
  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stderr);
  const lines = listed.stdout.trim().split("\n");
  assert.match(lines[0]!, new RegExp(`^${id}\\s+waiting\\s+Which date format do you want, ISO or US\\?`));
  assert.match(lines[1]!, new RegExp(`^${other.id}\\s+done\\s+Hello\\.`));

  const told = await w.sous("tell", id, "Use ISO.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Dates are ISO now.");

  const asked = w.turns().find((turn) => turn.prompt === "Pick the date format.")!;
  const answered = w.turns().filter((turn) => turn.texts?.at(-1) === "Use ISO.");
  assert.equal(answered.length, 1, "the answer starts one turn");
  assert.equal(answered[0]!.sessionId, asked.sessionId, "the agent goes on in its own session");
  assert.doesNotMatch(answered[0]!.prompt!, /Pick the date format/, "the session had the brief already");
  assert.deepEqual(thread(w, id), [
    [1, "person", "agent", "Pick the date format."],
    [2, "agent", "person", "Which date format do you want, ISO or US?"],
    [3, "person", "agent", "Use ISO."],
    [4, "agent", "done", "Dates are ISO now."],
  ]);
  assert.match((await w.sous("status", id)).stdout, /#3 person -> agent: Use ISO\./);
});

test("story 6: a hands-off run answers a question by itself, and the result lists what the agent assumed", async (t) => {
  const assumed = "- Assumed the release is named after a bird, since the last one was.\n";
  const w = world(t, [
    {
      match: "^Name the release\\.$",
      calls: [handoff("What should the release be called?", "person"), { tool: "Write", args: { file_path: ".sous/notes.md", content: assumed } }, handoff("Named the release Kestrel.")],
      answer: "Done.",
    },
  ]);
  const run = await runToEnd(w, "--hands-off", "Name the release.");
  assert.equal(run.status, "done");
  assert.equal(run.result, `Named the release Kestrel.\n\nNotes:\n${assumed.trimEnd()}`);

  assert.equal(w.turns().length, 1, "the agent went on in the same turn");
  const [turn] = w.turns();
  const asked = turn!.calls![0]!.reply!;
  assert.equal(asked.isError, true);
  assert.equal(asked.text, NOBODY);
  assert.notEqual(turn!.calls![2]!.reply?.isError, true, "the handoff to done went through");
  assert.match(turn!.system ?? "", /\.sous\/notes\.md/, "the system words name the notes file");
  assert.match(turn!.system ?? "", /decisions and assumptions/);
  assert.ok(existsSync(join(recordOf(w, run.id).folder, ".sous", "notes.md")));

  assert.deepEqual(
    thread(w, run.id).map(([, from, to]) => [from, to]),
    [
      ["person", "agent"],
      ["agent", "done"],
    ],
    "the refused question is no message",
  );
  assert.match((await w.sous("status", run.id)).stdout, /agent -> person, nobody is available: What should the release be called\?/);
});

test("story 7: a hands-off run parks on a route that needs approval, and sous approve lets it go on to done", async (t) => {
  const w = world(t, [
    { system: "You write the newsletter", match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { system: "You write the newsletter", match: "Approved\\.$", calls: [handoff("Sent: Ten tips for tidy dates.", "done")], answer: "Sent." },
  ]);
  w.agent("writer", "You write the newsletter.\n");
  w.workflow("newsletter", NEWSLETTER);
  const id = await start(w, "newsletter", "--hands-off");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.match(waited.stdout, /Draft: Ten tips for tidy dates\./);
  const asked = w.turns()[0]!.calls![0]!.reply!;
  assert.notEqual(asked.isError, true, "a route that needs approval is no question the run answers itself");
  assert.match((await w.sous("status", id)).stdout, /waits for your approval: Draft: Ten tips for tidy dates\./);

  const approved = await w.sous("approve", id);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.match(ended.stdout, /^Sent: Ten tips for tidy dates\./);
  assert.doesNotMatch(ended.stdout, /Notes:/, "no question was refused, so the result has no notes");

  const [first, second] = w.turns();
  assert.equal(w.turns().length, 2);
  assert.equal(second!.texts?.at(-1), "Approved.");
  assert.equal(second!.sessionId, first!.sessionId);
  assert.equal(readFileSync(join(recordOf(w, id).folder, "sent.txt"), "utf8"), "Sent: Ten tips for tidy dates.");
  assert.deepEqual(
    thread(w, id).map(([, from, to, text]) => [from, to, text]),
    [
      ["person", "writer", "Write this week's newsletter."],
      ["writer", "person", "Draft: Ten tips for tidy dates."],
      ["person", "writer", "Approved."],
      ["writer", "done", "Sent: Ten tips for tidy dates."],
    ],
  );
});

test("sous tell sends a draft that waits for approval back, and approve refuses a run with nothing to approve", async (t) => {
  const w = world(t, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { match: "Make it shorter\\.$", calls: [handoff("Draft: Five tips.", "person")], answer: "Asked." },
    { match: "Approved\\.$", calls: [handoff("Sent: Five tips.", "done")], answer: "Sent." },
  ]);
  w.workflow("newsletter", NEWSLETTER);
  const id = await start(w, "newsletter");
  assert.equal((await w.sous("wait", id)).code, 3);
  const told = await w.sous("tell", id, "Make it shorter.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const again = await w.sous("wait", id);
  assert.equal(again.code, 3, again.stdout + again.stderr);
  assert.match(again.stdout, /Draft: Five tips\./);
  assert.equal((await w.sous("approve", id)).code, 0);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.match(ended.stdout, /^Sent: Five tips\./);

  const late = await w.sous("approve", id);
  assert.equal(late.code, 1, "nothing waits for approval");
  assert.match(late.stderr, /approv/i);
});

test("sous approve with no member refuses when two members wait for approval, and names them", async (t) => {
  const w = world(t, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { match: "^Check the dates\\.$", calls: [handoff("Dates: all ISO.", "person")], answer: "Asked." },
    { match: "Approved\\.$", calls: [handoff("Sent.", "done")], answer: "Sent." },
  ]);
  const approval = ["    to:", "      person: { approval: true }", "      done: {}"];
  w.workflow("newsletter", ["---", "start: writer", "team:", "  writer:", ...approval, "  editor:", ...approval, "---", "Write this week's newsletter.", ""].join("\n"));
  const id = await start(w, "newsletter");
  assert.equal((await w.sous("wait", id)).code, 3);
  assert.equal((await w.sous("tell", id, "editor", "Check the dates.")).code, 0);
  await w.until("the editor's draft", () => readMessages(runOf(w, id)).some((m) => m.from === "editor" && m.approval === true));
  assert.equal((await w.sous("wait", id)).code, 3);

  const both = await w.sous("approve", id);
  assert.equal(both.code, 2, both.stdout + both.stderr);
  assert.equal(both.stderr.trim(), `sous: writer and editor wait for your approval in run ${id}. Name one: sous approve ${id} <member>.`);
  assert.equal(
    readMessages(runOf(w, id)).filter((m) => m.from === "person").length,
    2,
    "the refused approve sent nothing",
  );
  const one = await w.sous("approve", id, "editor");
  assert.equal(one.code, 0, one.stdout + one.stderr);
  assert.equal(one.stdout.trim(), "Sent to editor.");
});

test("--overseer answers a question in the person's place, with the brief, and the asker goes on in its session", async (t) => {
  const w = world(t, [
    { system: "You oversee the team", calls: [handoff("Use ISO dates.")], answer: "Answered." },
    { match: "^Pick the date format\\.$", calls: [handoff("Which date format do you want, ISO or US?", "person")], answer: "Asked." },
    { match: "Use ISO dates\\.$", calls: [handoff("Dates are ISO now.")], answer: "Done." },
  ]);
  w.agent("lead", "You oversee the team and answer its questions.\n");
  const run = await runToEnd(w, "--overseer", "lead", "Pick the date format.");
  assert.equal(run.status, "done");
  assert.equal(run.result, "Dates are ISO now.");
  assert.deepEqual(
    thread(w, run.id).map(([, from, to, text]) => [from, to, text]),
    [
      ["person", "agent", "Pick the date format."],
      ["agent", "overseer", "Which date format do you want, ISO or US?"],
      ["overseer", "agent", "Use ISO dates."],
      ["agent", "done", "Dates are ISO now."],
    ],
  );
  const overseer = w.turns().find((turn) => /You oversee the team/.test(turn.system ?? ""))!;
  assert.ok(overseer, "the overseer had a turn");
  assert.equal(overseer.texts?.at(-1), "Which date format do you want, ISO or US?");
  assert.match(overseer.prompt!, /Pick the date format\./, "the overseer gets the brief");
  const asker = w.turns().filter((turn) => !/You oversee the team/.test(turn.system ?? ""));
  assert.equal(asker.length, 2);
  assert.equal(asker[1]!.sessionId, asker[0]!.sessionId);
});

test("--overseer never answers a route that needs approval: the run still waits for the person", async (t) => {
  const w = world(t, [
    { system: "You oversee the team", calls: [handoff("Approved.")], answer: "Answered." },
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { match: "Approved\\.$", calls: [handoff("Sent.", "done")], answer: "Sent." },
  ]);
  w.agent("lead", "You oversee the team and answer its questions.\n");
  w.workflow("newsletter", NEWSLETTER);
  const id = await start(w, "newsletter", "--overseer", "lead", "--hands-off");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.equal(w.turns().filter((turn) => /You oversee the team/.test(turn.system ?? "")).length, 0, "the overseer had no turn");
  assert.deepEqual(readMessages(runOf(w, id)).at(-1) && [readMessages(runOf(w, id)).at(-1)!.from, readMessages(runOf(w, id)).at(-1)!.to], ["writer", "person"]);
});

test("story 11: sous tell reaches an agent while its turn runs, and the program reads it in that turn", async (t) => {
  const w = world(t, [{ match: "^Clean up the logs\\.$", tool: "true", hold: "go", calls: [handoff("Cleaned up, and kept the audit logs.")], answer: "Done." }]);
  const id = await start(w, "Clean up the logs.");
  const run = runOf(w, id);
  await w.until("the program to read the brief", () => readMessages(run)[0]?.read === true);

  const told = await w.sous("tell", id, "Keep the audit logs.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  await w.until("the message to reach the running turn", () => w.log().some((line) => (line.steer as { text?: string } | undefined)?.text === "Keep the audit logs." && line.state === "queued"));
  writeFileSync(join(w.dir, "go"), "");

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Cleaned up, and kept the audit logs.");
  assert.equal(w.turns().length, 1, "the message went into the running turn, and started no turn of its own");
  assert.ok(w.log().some((line) => (line.steer as { text?: string } | undefined)?.text === "Keep the audit logs." && line.state === "read"));
  const sessionId = w.turns()[0]!.sessionId!;
  assert.deepEqual(sessionTexts(w, sessionId), ["Clean up the logs.", "Keep the audit logs."], "the agent's next model call holds the message");
  assert.match((await w.sous("status", id)).stdout, /#2 person -> agent \(delivered mid-turn\): Keep the audit logs\./);
  assert.equal(readThread(run).length, 3);
});

test("sous tell sent as the turn ends with no more calls reaches the agent once, in the turn Claude Code runs for it, and is not sent again", async (t) => {
  // The turn reads no message after the tell: it makes no call once held, so Claude Code runs the
  // message as a turn of its own right after the result. That turn belongs to the agent's turn.
  // calls: [] keeps the fake from calling report by itself, which would read the message.
  const w = world(t, [
    { match: "^Clean up the logs\\.$", hold: "go", calls: [], answer: "Done." },
    { match: "^Keep the audit logs\\.$", calls: [handoff("Cleaned up, and kept the audit logs.")] },
  ]);
  const id = await start(w, "Clean up the logs.");
  const run = runOf(w, id);
  await w.until("the program to read the brief", () => readMessages(run)[0]?.read === true);

  const told = await w.sous("tell", id, "Keep the audit logs.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  await w.until("the message to reach the program", () => w.log().some((line) => (line.steer as { text?: string } | undefined)?.text === "Keep the audit logs." && line.state === "queued"));
  writeFileSync(join(w.dir, "go"), "");

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Cleaned up, and kept the audit logs.");
  assert.deepEqual(w.turns().map((line) => line.prompt), ["Clean up the logs.", "Keep the audit logs."], "the message was sent again as a new turn");
  const sessionId = w.turns()[0]!.sessionId!;
  assert.deepEqual(sessionTexts(w, sessionId), ["Clean up the logs.", "Keep the audit logs."], "the agent got the message more than once");
  assert.deepEqual(readMessages(run).filter((message) => message.text === "Keep the audit logs.").map((message) => message.read), [true], "the message was not marked read");
});
