// The live stories where the person answers: 5, 6, 7 and 11. stories.test.ts runs them. Their fake
// twins are in test/person.test.ts and test/page-actions.test.ts.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Home, Run } from "@sous-run/view";
import { api, apiWhen, post } from "../helpers/api.js";
import { HAIKU_OPTIONS, NOBODY, addWaitScript, assertHaiku, called, haikuAgent, liveWorld, onHaiku, recordOf, report, runOf, sessionById, sessionOf, thread, turnsOf } from "./world.js";
import { readMessages, readThread } from "../../src/store.js";

export async function story5(t: TestContext) {
  const w = liveWorld(t);
  const prompt = [
    "Ask the person two questions, one at a time, then report.",
    'Step 1: call the tool mcp__sous__handoff with to "person" and message "COLOR?", then end your turn.',
    'Step 2: when the answer comes, call the tool mcp__sous__handoff with to "person" and message "FRUIT?", then end your turn.',
    'Step 3: when that answer comes, call the tool mcp__sous__handoff with to "done" and message "PICKED <the color> <the fruit>", with the two answers in place of the brackets.',
    "Read no files and run no commands.",
  ].join("\n");
  const id = await w.start(...onHaiku("agent"), prompt);
  const asked = await w.wait(id);
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  assert.match(asked.stdout, /COLOR\?/);

  // A newer run that ends. The list still shows first the run that waits for the person.
  const other = await w.runToEnd(...onHaiku("agent"), 'Call the tool mcp__sous__handoff once, with to "done" and message "HELLO-5". Do nothing else.');
  assert.match(other.result ?? "", /HELLO-5/);
  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stderr);
  const lines = listed.stdout.trim().split("\n");
  assert.match(lines[0]!, new RegExp(`^${id}\\s+waiting\\s+.*COLOR\\?`), listed.stdout);
  assert.match(lines[1]!, new RegExp(`^${other.id}\\s+done\\s+.*HELLO-5`), listed.stdout);

  // The first answer comes from sous tell.
  const told = await w.sous("tell", id, "TEAL");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to agent.");
  const again = await w.wait(id);
  assert.equal(again.code, 3, again.stdout + again.stderr);
  assert.match(again.stdout, /FRUIT\?/);
  assert.match((await w.sous("status", id)).stdout, /^#3 person -> agent: TEAL$/m);

  // The second comes from the page: the run's row says it needs the person, with the question,
  // the run's own JSON gives the box its question, and the box's POST sends the answer.
  const url = await w.serve();
  const home = await api<Home>(url, "/api/home");
  const row = home.runs.find((one) => one.id === id);
  assert.ok(row, `/api/home lists run ${id}`);
  assert.equal(row.needsYou, true, "the run that waits for the person needs the person");
  assert.deepEqual(
    row.needs.map((need) => [need.member, need.kind]),
    [["agent", "question"]],
  );
  assert.match(row.needs[0]!.text, /FRUIT\?/);
  const done = home.runs.find((one) => one.id === other.id);
  assert.ok(done, `/api/home lists run ${other.id}`);
  assert.equal(done.needsYou, false, "the run that ended needs nobody");
  assert.equal(done.status, "done");
  const shown = await api<Run>(url, `/api/runs/${id}`);
  assert.equal(shown.status, "waiting");
  assert.match(shown.needs[0]?.text ?? "", /FRUIT\?/);
  assert.equal(shown.can.tell, true, "the page has a box to answer in");
  const sent = await post(url, `/runs/${id}/tell`, { text: "MANGO" });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(sent.json.out.trim(), "Sent to agent.");

  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PICKED/);
  assert.match(result, /TEAL/);
  assert.match(result, /MANGO/);
  report(t, id, result);

  const rows = thread(w, id);
  assert.deepEqual(
    rows.map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "agent"],
      [2, "agent", "person"],
      [3, "person", "agent"],
      [4, "agent", "person"],
      [5, "person", "agent"],
      [6, "agent", "done"],
    ],
  );
  assert.deepEqual([rows[0]![3], rows[2]![3], rows[4]![3]], [prompt, "TEAL", "MANGO"]);

  // Each answer starts one turn, in the agent's own session, which had the brief already.
  const turns = turnsOf(w, id, "agent");
  assert.deepEqual(
    turns.map((turn) => turn.prompt),
    [prompt, "TEAL", "MANGO"],
  );
  const texts = sessionById(w, sessionOf(w, id, "agent")).texts;
  assert.ok(texts.includes("TEAL") && texts.includes("MANGO"), "both answers reached the one session");
  assert.equal(texts.filter((text) => text.includes(prompt)).length, 1, "the brief reached the session once");

  const after = await apiWhen<Home>(url, "/api/home", "the run to show as done", (json) => json.runs.find((one) => one.id === id)?.status === "done", 180_000);
  const finished = after.runs.find((one) => one.id === id)!;
  assert.equal(finished.needsYou, false, "nothing needs the person any more");
  assert.deepEqual(finished.needs, []);
  assert.match(finished.result ?? "", /PICKED/);
  assertHaiku(t, w, id, other.id);
}

export async function story6(t: TestContext) {
  const w = liveWorld(t);
  const prompt = [
    "Do these three steps in order, one at a time.",
    'Step 1: call the tool mcp__sous__handoff with to "person" and message "Which name?". The call is refused, since nobody is available in this run.',
    'Step 2: add the line "- Assumed the name KESTREL." to the notes file of the run, the file your system instructions name.',
    'Step 3: call the tool mcp__sous__handoff with to "done" and message "Named it KESTREL.", then end your turn.',
  ].join("\n");

  const run = await w.runToEnd("--hands-off", ...onHaiku("agent"), prompt);
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  report(t, run.id, result);

  // The result is the handoff's message, then the notes the agent wrote.
  const notes = readFileSync(join(recordOf(w, run.id).folder, ".sous", "notes.md"), "utf8");
  assert.match(notes, /KESTREL/);
  const handed = readMessages(runOf(w, run.id)).at(-1)!.text;
  assert.match(handed, /KESTREL/);
  assert.equal(result, `${handed}\n\nNotes:\n${notes.trim()}`);

  // The question was refused within the turn, and the agent went on in it.
  const turns = turnsOf(w, run.id, "agent");
  assert.equal(turns.length, 1, "the agent went on in the same turn");
  assert.ok(
    turns[0]!.lines.some((line) => line.kind === "toolResult" && line.isError && line.text.includes(NOBODY)),
    "the handoff to the person got the answer that nobody is available",
  );
  assert.deepEqual(
    thread(w, run.id).map(([, from, to]) => [from, to]),
    [
      ["person", "agent"],
      ["agent", "done"],
    ],
    "the refused question is no message",
  );
  assert.match((await w.sous("status", run.id)).stdout, /agent -> person, nobody is available: .*Which name\?/);
  assertHaiku(t, w, run.id);
}

export async function story7(t: TestContext) {
  const w = liveWorld(t);
  w.agent("writer", haikuAgent("writer", "You are the writer of a test team. Follow the brief of the run exactly."));
  w.workflow(
    "newsletter",
    [
      "---",
      "team:",
      "  writer:",
      ...HAIKU_OPTIONS,
      "    to:",
      "      person: { approval: true }",
      '      done: { run: "cat > sent.txt; echo sent" }',
      "---",
      "Draft and send a newsletter of one line. Do these two steps, one turn each.",
      'Step 1: call the tool mcp__sous__handoff with to "person" and message "TIDY-DATES", then end your turn.',
      'Step 2: when your prompt is "Approved.", call the tool mcp__sous__handoff with to "done" and message "TIDY-DATES", then end your turn.',
      "Read no files and run no commands.",
      "",
    ].join("\n"),
  );
  const id = await w.start("newsletter", "--hands-off");
  const waited = await w.wait(id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.match(waited.stdout, /TIDY-DATES/);
  const [first] = turnsOf(w, id, "writer");
  assert.ok(
    first!.lines.some((line) => line.kind === "toolResult" && !line.isError && /approval/.test(line.text)),
    "a route that needs approval is no question the run answers itself",
  );
  assert.match((await w.sous("status", id)).stdout, /writer waits for your approval: .*TIDY-DATES/);

  const approved = await w.sous("approve", id);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  assert.equal(approved.stdout.trim(), "Sent to writer.");
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /^.*TIDY-DATES/);
  assert.doesNotMatch(result, /Notes:/, "no question was refused, so the result has no notes");
  report(t, id, result);

  const turns = turnsOf(w, id, "writer");
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, "Approved.");
  // The approval reached the session of the writer's first turn.
  const firstSessions = w.sessions().filter((session) => !session.subagent && session.texts.includes(turns[0]!.prompt));
  assert.deepEqual(
    firstSessions.map((session) => session.id),
    [sessionOf(w, id, "writer")],
    "the writer's first turn ran in the session sous keeps for it",
  );
  assert.ok(firstSessions[0]!.texts.includes("Approved."), "the approval reached the session of the writer's first turn");
  const rows = thread(w, id);
  assert.deepEqual(
    rows.map(([, from, to]) => [from, to]),
    [
      ["person", "writer"],
      ["writer", "person"],
      ["person", "writer"],
      ["writer", "done"],
    ],
  );
  assert.equal(rows[2]![3], "Approved.");
  assert.equal(readFileSync(join(recordOf(w, id).folder, "sent.txt"), "utf8"), rows[3]![3], "the route's command got the message");
  assertHaiku(t, w, id);
}

export async function story11(t: TestContext) {
  const w = liveWorld(t);
  addWaitScript(w);
  const prompt = [
    "Step 1: run the shell command ./wait.sh 25 with the Bash tool, in the current folder, and wait for it to finish.",
    'Step 2: call the tool mcp__sous__handoff with to "done" and a message that is the word CLEANED, then each code word the person sent you since this task began, if any.',
    "Do nothing else.",
  ].join("\n");
  const id = await w.start(...onHaiku("agent"), prompt);
  const run = runOf(w, id);
  await w.until("the agent to run the script", () => readMessages(run)[0]?.read === true && called(w, id, "agent", /wait\.sh/));

  const told = await w.sous("tell", id, "Keep the code word OWL.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to agent.");

  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /CLEANED/);
  assert.match(result, /OWL/, "the agent read the message in its running turn");
  report(t, id, result);

  const messages = readMessages(run);
  assert.equal(messages[1]!.text, "Keep the code word OWL.");
  assert.equal(messages[1]!.steered, true, "the message went into the running turn");
  assert.equal(turnsOf(w, id, "agent").length, 1, "the message started no turn of its own");
  assert.ok(
    turnsOf(w, id, "agent")[0]!.lines.some((line) => line.role === "user" && line.kind === "text" && line.text.includes("Keep the code word OWL.")),
    "the transcript shows the message inside the turn",
  );
  assert.ok(
    sessionById(w, sessionOf(w, id, "agent")).queued.includes("Keep the code word OWL."),
    "claude's own session holds the message, taken in during the running turn",
  );
  assert.match((await w.sous("status", id)).stdout, /^#2 person -> agent \(delivered mid-turn\): Keep the code word OWL\.$/m);
  assert.equal(readThread(run).length, 3);
  assert.ok(existsSync(join(recordOf(w, id).folder, "wait.sh")));
  assertHaiku(t, w, id);
}
