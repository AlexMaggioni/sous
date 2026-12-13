// Helpers, on the fakes with a real worker process (design 8.3, 5.1, 5.2 part 6, 5.4, 7.1 and
// 17.3): an agent starts two helpers, ends its turn, gets both results as messages and hands off,
// the transcript holds the note and the prompt of each turn, a result steers into a running turn, a helper is a saved workflow, an agent, a workflow file or
// a plain session, a helper's question goes to its starter, which answers with tell, also when the
// question steers into the starter's running turn, unless the person answers first, a handoff stops the helpers that still work, a kill with two helpers at
// work goes on after a resume, a helper may work in a worktree of its own where the setup runs
// first, and the views show the helpers as frames under the entry that started them.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun, tellRun } from "../src/control.js";
import { entryDir, readTranscript } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { readState } from "../src/store.js";
import { TOOLS } from "../src/tools.js";
import { runView } from "../src/views.js";
import { write } from "./helpers/files.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, git, handoff, promptOf, release, repliesOf, steers, withEnv, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** The variables that make the worker kill itself after the first save of state.json that matches `match`. */
const killAt = (match: string): Record<string, string> => ({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: match });

const ON = { mode: "on", max: 8, depth: 2 } as const;

/** A ticket of one step whose agent may start helpers. */
const TICKET = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: ON })]);

/** The ticket, with a step after it. */
const THEN_WRAP = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: ON, exits: [exit("next", "after")] }), agent("after", "Wrap up.")]);

/** A call of the tool start. */
const start = (name: string, prompt?: string, more: Record<string, unknown> = {}): FakeCallRule => ({ tool: "start", args: { name, ...(prompt === undefined ? {} : { prompt }), ...more } });

/** A call of the tool tell. */
const tell = (helper: string, message: string): FakeCallRule => ({ tool: "tell", args: { helper, message } });

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose step prompt is `prompt`. */
const turnOf = (w: World, prompt: string): FakeLine => {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
};

/** The helper events of a run, as [frame, entry, name, what, why]. */
const helperEvents = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "helper" ? [[event.frame, event.entry, event.name, event.what, event.why]] : []));

/** The reply to a start that worked, for a helper that shares the starter's folder. */
const started = (name: string, shape: string, folder: string) =>
  `Started the helper ${name}: ${shape} It shares your folder ${folder}. Its result comes to you as a message from ${name}. Go on with your work, or end your turn without a handoff to wait for the result.`;

/** The reply to the handoff of a helper's last step. */
const helperLast = (name: string, step: string) => `Handed off. This was the last step of the helper ${name}, so your message goes to the step ${step}, which started it. End your turn now.`;

/** The first entry of the root frame, its turn count and whether a turn runs. */
const starterOf = (w: World, id: string) => readState(w.run(id)).frames[""]?.current;

test("an agent starts two helpers, ends its turn, gets both results as messages and hands off, and the views show the helpers under its entry", async (t) => {
  const w = world(t, [
    { match: "The helper critic is done", calls: [handoff("Both helpers reported.")] },
    { match: "The helper scout is done", calls: [] },
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.", { why: "To find the code first." }), start("critic", "Read the tests.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [handoff("The parser is in src/parse.ts.")] },
    { match: "Read the tests\\.$", hold: "critic-go", calls: [handoff("The tests cover the happy path.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "scout-go");
  await w.until("the starter's second turn to end", () => starterOf(w, id)?.turn === 2 && !starterOf(w, id)?.running);
  release(w, "critic-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Both helpers reported.");

  const folder = w.record(id).folder;
  const first = turnOf(w, "Implement the ticket.");
  assert.equal(
    noteOf(first),
    [
      "You are in the step implement of the workflow ticket. This is entry 1.",
      "",
      "You may start helpers in this step, at most 8.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(repliesOf(first.calls), [
    [true, started("scout", "a plain session on Claude Code, since no workflow or agent is named scout.", folder)],
    [true, started("critic", "a plain session on Claude Code, since no workflow or agent is named critic.", folder)],
  ]);

  const scout = turnOf(w, "Find the parser.");
  assert.equal(
    noteOf(scout),
    [
      "You are in the step main of the helper scout, which the step implement started. This is entry 1.",
      "",
      "You may start helpers in this step, at most 8.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the helper scout, and the message goes to the step implement.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(repliesOf(scout.calls), [[true, helperLast("scout", "implement")]]);
  assert.equal(scout.cwd, folder, "the helper shares the starter's folder");

  const one = turnOf(w, "The parser is in src/parse.ts.");
  assert.equal(noteOf(one), "The helper scout is done. 1 of your 2 helpers still works: critic. The message below is from scout.");
  const two = turnOf(w, "The tests cover the happy path.");
  assert.equal(noteOf(two), "The helper critic is done. No helper of yours still works. The message below is from critic.");
  assert.equal(w.turns().length, 5, "the starter took no turn while it waited");

  assert.deepEqual(helperEvents(w, id), [
    ["", "implement.1", "scout", "started", "To find the code first."],
    ["", "implement.1", "critic", "started", undefined],
    ["", "implement.1", "scout", "ended", undefined],
    ["", "implement.1", "critic", "ended", undefined],
  ]);

  const view = runView(w.home, id);
  const frames = view.frame.steps[0]!.entries[0]!.frames;
  assert.deepEqual(
    frames.map((frame) => [frame.path, frame.kind, frame.workflow, frame.ended, frame.steps.map((step) => [step.id, step.state, step.entries.map((entry) => entry.path)])]),
    [
      ["implement.1/~scout", "helper", "scout", true, [["main", "done", ["implement.1/~scout/main.1"]]]],
      ["implement.1/~critic", "helper", "critic", true, [["main", "done", ["implement.1/~critic/main.1"]]]],
    ],
  );
  assert.equal(frames[0]!.steps[0]!.entries[0]!.message, "The parser is in src/parse.ts.");
  assert.ok(existsSync(join(w.run(id).dir, "steps", "implement", "1", "helpers", "scout", "steps", "main", "1", "entry.json")), "a helper's frame is helpers/<name> in the starter's entry folder");
});

test("the transcript holds the whole prompt of each turn the agent got: the step's note before its task, and a helper's note before its result", async (t) => {
  const w = world(t, [
    { match: "The helper scout is done", calls: [handoff("Used the result.")] },
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [handoff("The parser is in src/parse.ts.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  // The result starts a turn of its own only when the starter's first turn has ended.
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "scout-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Used the result.");

  // What the agent got in a turn: the note and the prompt, as the fake read them.
  const got = (line: FakeLine) => line.texts?.join("") ?? line.prompt!;
  const RESULT = "The helper scout is done. No helper of yours still works. The message below is from scout.\n\nThe parser is in src/parse.ts.";
  assert.equal(got(turnOf(w, "The parser is in src/parse.ts.")), RESULT);
  const said = (path: string) =>
    readFileSync(join(entryDir(w.run(id), path), "transcript.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { turn: number; role: string; text: string })
      .filter((line) => line.role === "user")
      .map((line) => [line.turn, line.text]);
  assert.deepEqual(said("implement.1"), [
    [1, got(turnOf(w, "Implement the ticket."))],
    [2, RESULT],
  ]);
  assert.ok(String(said("implement.1")[0]![1]).startsWith("You are in the step implement of the workflow ticket."), "the first turn's line has the step's note");
  assert.deepEqual(said("implement.1/~scout/main.1"), [[1, got(turnOf(w, "Find the parser."))]]);
});

test("a helper's result steers into the starter's running turn", async (t) => {
  const w = world(t, []);
  w.rules([
    // The fake runs a Bash call with execSync and reads no message while it runs, so the turn sleeps instead.
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")], sleep: { ms: 60_000 } },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "^Continue, or call handoff", calls: [handoff("Used the result.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the result to reach the running turn", () => steers(w, "queued").length === 1);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Used the result.");
  assert.deepEqual(steers(w, "read"), ["The helper scout is done. No helper of yours still works. The message below is from scout.\n\nFound it."]);
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Implement the ticket.", "Find the parser.", "Continue, or call handoff when this step's work is done."],
  );
});

test("a helper's result sent into a turn that ends with no call reaches the agent once, and the turn Claude Code starts for it hands off with no call cut", async (t) => {
  // Gate 3's first try of slice 4: the result came while the starter's turn wrote its last words.
  // Claude Code took the message in and ran it as a turn of its own after the result, where the
  // agent called handoff. initDelayMs stands for the model's time before that call.
  const ALPHA = "The helper alpha is done. No helper of yours still works. The message below is from alpha.\n\nAlpha found the parser.";
  const LAST = "Handed off. This was the last step, so the run ends with your message as its result. End your turn now.";
  const w = world(t, [
    { match: "The helper alpha is done", initDelayMs: 300, calls: [handoff("Both helpers reported.")] },
    { match: "The helper beta is done", hold: "starter-go", calls: [] },
    { match: "Implement the ticket\\.$", calls: [start("alpha", "Find the parser."), start("beta", "Read the tests.")] },
    { match: "Find the parser\\.$", hold: "alpha-go", calls: [handoff("Alpha found the parser.")] },
    { match: "Read the tests\\.$", calls: [handoff("Beta read the tests.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the starter's second turn to run", () => starterOf(w, id)?.turn === 2 && starterOf(w, id)?.running === true);
  release(w, "alpha-go");
  await w.until("alpha's result to reach the running turn", () => steers(w, "queued").length === 1);
  release(w, "starter-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Both helpers reported.");

  const sent = w.turns().filter((line) => line.prompt!.includes("Alpha found the parser."));
  assert.deepEqual(sent.map((line) => line.prompt), [ALPHA], "alpha's result did not reach the agent once");
  assert.deepEqual(sent[0]!.calls?.map((call) => [call.tool, call.reply]), [["handoff", { text: LAST, isError: false }]], "the handoff call was cut");
  assert.equal(w.turns().filter((line) => promptOf(line).startsWith("Continue")).length, 0, "the handoff needed a Continue turn");

  const transcript = readTranscript(w.run(id), "implement.1");
  const told = transcript.findIndex((line) => line.role === "user" && line.text === ALPHA);
  assert.ok(told >= 0, "the transcript does not have the message sent in");
  assert.equal(transcript.filter((line) => line.role === "user" && line.text === ALPHA).length, 1);
  assert.deepEqual(
    transcript.slice(told + 1).flatMap((line) => (line.kind === "toolCall" || line.kind === "toolResult" ? [[line.kind, line.toolName ?? null, line.text, line.isError ?? false]] : [])),
    [
      ["toolCall", "mcp__sous__handoff", JSON.stringify({ message: "Both helpers reported." }), false],
      ["toolResult", null, LAST, false],
    ],
  );
});

test("a helper is a saved workflow with inputs, an agent, a workflow file or a plain session, each as its start's reply says", async (t) => {
  const w = world(t, [
    { match: "^Continue, or call handoff", calls: [handoff("All four reported.")] },
    { match: "No helper of yours still works", calls: [handoff("All four reported.")] },
    { match: "is done\\.", calls: [] },
    {
      match: "Implement the ticket\\.$",
      calls: [
        start("review", "Look at the parser.", { inputs: { focus: "speed" }, why: "A second pair of eyes." }),
        start("critic", "Look for risks."),
        start("flows/check.yaml"),
        start("scout", "Find the parser.", { set: ["effort=low"] }),
      ],
    },
    { match: "Read the change for speed\\.$", calls: [handoff("Reviewed.")] },
    { match: "Look for risks\\.$", calls: [handoff("No risks.")] },
    { match: "Run the checks\\.$", calls: [handoff("Checked.")] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
  ]);
  write(w.projectDir, {
    ".sous/workflows/review.yaml": "name: review\ninputs:\n  focus: { type: string, required: true }\nsteps:\n  - id: read\n    prompt: Read the change for {{focus}}.\n",
    ".sous/agents/critic.md": "---\ndescription: Finds what can go wrong.\n---\nYou look for risks.\n",
    "flows/check.yaml": "name: check\nsteps:\n  - id: run-checks\n    prompt: Run the checks.\n",
  });
  git(w.projectDir, "add", "flows/check.yaml");
  git(w.projectDir, "commit", "--quiet", "-m", "A workflow file");
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "All four reported.");

  const folder = w.record(id).folder;
  assert.deepEqual(repliesOf(turnOf(w, "Implement the ticket.").calls), [
    [true, started("review", "the workflow review with 1 step, read.", folder)],
    [true, started("critic", "the agent critic on Claude Code.", folder)],
    [true, started("check", "the workflow file flows/check.yaml with 1 step, run-checks.", folder)],
    [true, started("scout", "a plain session on Claude Code, low, since no workflow or agent is named scout.", folder)],
  ]);
  assert.equal(
    noteOf(turnOf(w, "Read the change for speed.")),
    [
      "You are in the step read of the helper review, which the step implement started. This is entry 1.",
      "",
      "The step implement started this helper with this message:",
      "",
      "Look at the parser.",
      "",
      "You may start helpers in this step, at most 8.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the helper review, and the message goes to the step implement.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.match(turnOf(w, "Look for risks.").system ?? "", /You look for risks\./, "the agent's role is in its session's system prompt");
  assert.deepEqual(
    helperEvents(w, id)
      .filter((event) => event[3] === "ended")
      .map((event) => event[2])
      .sort(),
    ["check", "critic", "review", "scout"],
  );
  const step = w.record(id).plan.helpers!["implement.1/~scout"]!.steps[0]!;
  assert.equal(step.kind === "agent" && step.settings.effort, "low", "set reaches the helper's settings");
});

test("a helper's question goes to its starter, which answers with tell", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [ask("Which parser, the old or the new?")] },
    { match: "asks the question below", calls: [tell("scout", "The new one.")] },
    { match: "which started you, answered:", calls: [handoff("The new parser is in src/new.ts.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  // The question starts a turn of its own only when the starter's first turn has ended.
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "scout-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");

  assert.deepEqual(repliesOf(turnOf(w, "Find the parser.").calls), [
    [true, "Asked the step implement, which started you and answers in the person's place. End your turn now. The answer comes as your next message."],
  ]);
  const asks = turnOf(w, "Which parser, the old or the new?");
  assert.equal(
    noteOf(asks),
    "The helper scout asks the question below and waits for your answer. Answer with the tool tell, with scout as the helper. If only the person can answer, ask them with the tool ask, then pass the answer on. Your one helper still works: scout.",
  );
  assert.deepEqual(repliesOf(asks.calls), [[true, "Sent to the helper scout. It reaches its running turn, or comes as its next message."]]);
  assert.equal(turnOf(w, "The step implement, which started you, answered:\n\nThe new one.").sessionId, turnOf(w, "Find the parser.").sessionId);
  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "question" ? [[event.frame, event.entry, event.to]] : [])),
    [["implement.1/~scout", "implement.1/~scout/main.1", "starter"]],
  );
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "answer" ? [[event.entry, event.by, event.text]] : [])),
    [["implement.1/~scout/main.1", "implement.1", "The new one."]],
  );
});

test("a helper's question steers into the starter's running turn and reaches it once, and the starter answers in that turn", async (t) => {
  const QUESTION = "Which parser, the old or the new?";
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("alpha", "Read the tests."), start("scout", "Find the parser.")] },
    { match: "Read the tests\\.$", hold: "alpha-go", calls: [handoff("Alpha read the tests.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [ask(QUESTION)] },
    // The turn alpha's result starts holds in a tool call, reads the question after it, and answers.
    { match: "The helper alpha is done", tool: "true", hold: "starter-go", calls: [tell("scout", "The new one.")] },
    { match: "which started you, answered:", calls: [handoff("The new parser is in src/new.ts.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "alpha-go");
  await w.until("the starter's turn for alpha's result to run", () => starterOf(w, id)?.turn === 2 && starterOf(w, id)?.running === true);
  release(w, "scout-go");
  await w.until("the question to reach the running turn", () => steers(w, "queued").length === 1);
  release(w, "starter-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");

  assert.deepEqual(steers(w, "read"), [
    `The helper scout asks the question below and waits for your answer. Answer with the tool tell, with scout as the helper. If only the person can answer, ask them with the tool ask, then pass the answer on. 1 of your 2 helpers still works: scout.\n\n${QUESTION}`,
  ]);
  const starter = turnOf(w, "Implement the ticket.").sessionId;
  assert.deepEqual(
    w.turns().filter((line) => line.sessionId === starter).map(promptOf),
    ["Implement the ticket.", "Alpha read the tests.", "The new parser is in src/new.ts."],
    "the question started a turn of the starter's",
  );
  assert.deepEqual(repliesOf(turnOf(w, "Alpha read the tests.").calls), [[true, "Sent to the helper scout. It reaches its running turn, or comes as its next message."]]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "answer" ? [[event.entry, event.by, event.text]] : [])),
    [["implement.1/~scout/main.1", "implement.1", "The new one."]],
  );
});

test("in a hands-off run, the starter reads that it decides the answer", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [ask("Which parser?")] },
    { match: "asks the question below", calls: [tell("scout", "The new one.")] },
    { match: "which started you, answered:", calls: [handoff("Found.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, handsOff: true });
  // The question starts a turn of its own only when the starter's first turn has ended.
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "scout-go");
  assert.equal(await w.settled(id), "done");
  assert.equal(
    noteOf(turnOf(w, "Which parser?")),
    "The helper scout asks the question below and waits for your answer. Answer with the tool tell, with scout as the helper. Nobody else answers in this run, so decide, write what you assumed in the notes, and answer. Your one helper still works: scout.",
  );
});

test("the person may answer a helper's question first, and the starter's later tell finds the helper ended", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [ask("Which parser?")] },
    { match: "asks the question below", hold: "starter-go", calls: [tell("scout", "The old one.")] },
    { match: "The person answered:", calls: [handoff("Found the new one.")] },
    { match: "^Continue, or call handoff", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  // The question starts a turn of its own only when the starter's first turn has ended.
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  release(w, "scout-go");
  await w.until("the helper to ask", () => readState(w.run(id)).frames["implement.1/~scout"]?.current?.asked?.to === "starter");
  // The person answers once the starter's turn for the question runs, so the starter has the question first.
  await w.until("the starter's turn for the question to run", () => starterOf(w, id)?.turn === 2 && starterOf(w, id)?.running === true);
  assert.equal(tellRun(w.home, id, { entry: "implement.1/~scout/main.1", text: "The new one." }), "Sent to implement.1/~scout/main.1.");
  await w.until("the helper to end", () => helperEvents(w, id).some((event) => event[3] === "ended"));
  release(w, "starter-go");
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(repliesOf(turnOf(w, "Which parser?").calls), [[false, "The helper scout has ended, so nothing reads your message."]]);
  assert.deepEqual(steers(w, "read"), ["The helper scout is done. No helper of yours still works. The message below is from scout.\n\nFound the new one."]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "answer" ? [[event.entry, event.by]] : [])),
    [["implement.1/~scout/main.1", "person"]],
  );
});

test("a handoff stops the helpers that still work", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), start("critic", "Read the tests.")] },
    { match: "Find the parser\\.$", hold: "scout-go", calls: [handoff("Found.")] },
    { match: "Read the tests\\.$", calls: [], sleep: { ms: 60_000 } },
    { match: "The helper scout is done", calls: [handoff("Enough.")] },
    { match: "Wrap up\\.$", hold: "after-go", calls: [handoff("Wrapped.")] },
  ]);
  // The starter hands off to a step that holds, so the run still runs when the helper's program must end.
  const { id } = startRun(w.home, THEN_WRAP, { project: w.projectDir });
  await w.until("the starter's first turn to end", () => starterOf(w, id)?.turn === 1 && !starterOf(w, id)?.running);
  await w.until("the critic's turn", () => w.turns().some((line) => promptOf(line) === "Read the tests."));
  const pid = turnOf(w, "Read the tests.").pid!;
  release(w, "scout-go");
  await w.until("the next step to be entered", () => readState(w.run(id)).frames[""]?.current?.path === "after.1");
  // The Claude adapter cuts a turn by closing its program, so the critic's program ends long before its sleep of 60 s would.
  await w.until("the critic's program to end", () => !alive(pid), 5_000);
  assert.equal(w.record(id).status, "running", "the run still runs when the helper's program has ended");
  release(w, "after-go");
  assert.equal(await w.settled(id, 20_000), "done");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" && event.entry === "implement.1" ? [event.message] : [])),
    ["Enough."],
  );
  assert.deepEqual(
    helperEvents(w, id).map((event) => [event[2], event[3]]),
    [
      ["scout", "started"],
      ["critic", "started"],
      ["scout", "ended"],
      ["critic", "stopped"],
    ],
  );
  const state = readState(w.run(id));
  assert.ok(state.frames["implement.1/~critic"]!.ended, "the stopped helper's frame has ended");
  assert.equal(state.frames["implement.1/~critic"]!.current, undefined);
  const critic = runView(w.home, id).frame.steps[0]!.entries[0]!.frames[1]!;
  assert.deepEqual([critic.path, critic.ended, critic.steps[0]!.entries[0]!.state], ["implement.1/~critic", true, "stopped"]);
});

test("a kill with two helpers at work goes on after a resume, each helper in its session and the starter waiting for both", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), start("critic", "Read the tests.")] },
    { match: "Find the parser\\.$", hold: "never", calls: [] },
    { match: "Read the tests\\.$", hold: "never", calls: [] },
    { match: "^Continue the task\\.$", calls: [] },
    { match: "^Continue, or call handoff", calls: [handoff("Resumed.")] },
    { match: "No helper of yours still works", calls: [handoff("Both done.")] },
    { match: "is done\\.", calls: [] },
  ]);
  const both = ['"implement\\.1/~scout": \\{[^~]*"main": \\{\\s*"id"', '"implement\\.1/~critic": \\{[^~]*"main": \\{\\s*"id"'].map((one) => `(?=[\\s\\S]*${one})`).join("");
  const { id, pid } = withEnv(killAt(`^${both}`), () => startRun(w.home, TICKET, { project: w.projectDir }));
  await w.until("the worker to be killed", () => !alive(pid!), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  const sessions = (frame: string) => readState(w.run(id)).frames[frame]!.sessions.main!.id;
  const before = { scout: sessions("implement.1/~scout"), critic: sessions("implement.1/~critic") };

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(
    helperEvents(w, id)
      .filter((event) => event[3] === "ended")
      .map((event) => event[2])
      .sort(),
    ["critic", "scout"],
  );
  for (const name of ["scout", "critic"] as const) {
    const resumed = w.turns().filter((line) => line.sessionId === before[name] && promptOf(line) === "Continue the task.");
    assert.equal(resumed.length, 1, `${name} went on in its session`);
    assert.equal(resumed[0]!.resume, true);
  }
});

test("a helper with place worktree works in a worktree of its own, where the project's setup ran first", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.", { place: "worktree" })] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  write(w.projectDir, { "setup.sh": "#!/bin/sh\npwd > setup-ran\n" });
  git(w.projectDir, "add", "setup.sh");
  git(w.projectDir, "commit", "--quiet", "-m", "Setup");
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, setup: "setup.sh" });
  assert.equal(await w.settled(id), "done");

  const name = `${id}-implement-1-scout`;
  const folder = join(w.home.worktrees, name);
  const branch = `sous/${name}`;
  assert.deepEqual(repliesOf(turnOf(w, "Implement the ticket.").calls), [
    [
      true,
      `Started the helper scout: a plain session on Claude Code, since no workflow or agent is named scout. It works in ${folder} on the branch ${branch}, made from your last commit. Your uncommitted changes are not in it. The project's setup runs there first. Its result comes to you as a message from scout. Go on with your work, or end your turn without a handoff to wait for the result.`,
    ],
  ]);
  assert.equal(turnOf(w, "Find the parser.").cwd, folder);
  assert.equal(readFileSync(join(folder, "setup-ran"), "utf8").trim(), folder);
  assert.deepEqual(w.record(id).worktrees.at(-1), { folder, branch, frame: "implement.1/~scout" });
  assert.equal(git(folder, "branch", "--show-current"), branch);
  assert.equal(noteOf(turnOf(w, "Found it.")), `The helper scout is done. It worked on the branch ${branch} in ${folder}. No helper of yours still works. The message below is from scout.`);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.frame, event.phase, event.code]] : [])),
    [
      ["", "setup", 0],
      ["implement.1/~scout", "setup", 0],
    ],
  );
});

test("the descriptions of start and tell speak of steps and helpers, with no members or run ids", () => {
  const texts = JSON.stringify(TOOLS.filter((tool) => tool.name === "start" || tool.name === "tell"));
  assert.doesNotMatch(texts, /member|run id/);
  assert.match(texts, /\.yaml or \.yml/);
});
