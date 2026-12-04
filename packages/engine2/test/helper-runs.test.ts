// Story 12 in docs/features/teams/DESIGN.md: a member starts helpers with the tool start(name,
// prompt). Each helper is a run of its own, and its handoff comes back to the member that started it
// as a message from the helper. While a member's helpers run and its turn ends without a handoff,
// the member waits for their messages. sous2 status shows the helpers under their run, and stop,
// resume and discard of the run act on them too.

import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { alive, handoff, processes, recordOf, runOf, start, thread, world, type FakeLine } from "./helpers/world.js";

/** A start call for a fake rule. */
const startCall = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });

/** The turns of one member, by the system text of its session. */
const turnsOf = (lines: FakeLine[], member: string) => lines.filter((line) => line.system?.startsWith(`You are ${member},`));

/** The text a turn's prompt ends with: the last text when the turn has a note, else the prompt. */
const promptOf = (line: FakeLine) => line.texts?.at(-1) ?? line.prompt!;

const CONTINUE = "Continue, or hand off when you are done.";

test("story 12: a member starts two helpers, gets both results as messages, and hands to done with an answer that uses both", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Compare the two parsers\\.$", calls: [startCall("reader", "Read parser A."), startCall("reader", "Read parser B.")], answer: "Started two readers." },
    { system: "You are agent,", match: "^Parser A is a recursive descent parser\\.$", calls: [], answer: "Waiting for parser B." },
    { system: "You are agent,", match: "^Parser B is a table-driven parser\\.$", calls: [handoff("A is recursive descent and B is table-driven, so B is easier to extend.")], answer: "Done." },
    { system: "You are reader,", match: "^Read parser A\\.$", calls: [handoff("Parser A is a recursive descent parser.")], answer: "Done." },
    { system: "You are reader,", match: "^Read parser B\\.$", hold: "release-b", calls: [handoff("Parser B is a table-driven parser.")], answer: "Done." },
  ]);

  const id = await start(w, "Compare the two parsers.");
  // The second helper goes on only once the member has read the first one's result, so the results
  // come in a known order.
  await w.until("the agent to read the first helper's result", () => turnsOf(w.turns(), "agent").some((turn) => promptOf(turn) === "Parser A is a recursive descent parser."));
  writeFileSync(join(w.dir, "release-b"), "");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "A is recursive descent and B is table-driven, so B is easier to extend.");

  const agent = turnsOf(w.turns(), "agent");
  assert.equal(agent.length, 3, "one turn for the brief and one for each helper's result");
  assert.match(agent[0]!.system!, /mcp__sous__start/, "the member's words name the start tool");
  const [first, second] = agent[0]!.calls!;
  assert.notEqual(first!.reply!.isError, true, first!.reply!.text);
  assert.match(first!.reply!.text!, /\breader\b/);
  assert.notEqual(second!.reply!.isError, true, second!.reply!.text);
  assert.match(second!.reply!.text!, /\breader-2\b/, "the second helper of the same name gets a name of its own");
  assert.equal(promptOf(agent[1]!), "Parser A is a recursive descent parser.");
  assert.match(agent[1]!.texts![0]!, /from reader\./);
  assert.equal(promptOf(agent[2]!), "Parser B is a table-driven parser.");
  assert.match(agent[2]!.texts![0]!, /from reader-2\./);
  assert.ok(!agent.some((turn) => promptOf(turn) === CONTINUE), "the member waits for its helpers rather than being told to continue");

  const record = recordOf(w, id);
  assert.deepEqual(
    record.helpers?.map((helper) => [helper.name, helper.member]),
    [
      ["reader", "agent"],
      ["reader-2", "agent"],
    ],
  );
  for (const helper of record.helpers!) {
    const child = recordOf(w, helper.id);
    assert.equal(child.status, "done");
    assert.deepEqual(child.parent, { run: id, member: "agent", name: helper.name });
    assert.equal(realpathSync(child.folder), realpathSync(record.folder), "a helper works in its starter's folder");
  }
  for (const turn of turnsOf(w.turns(), "reader")) assert.equal(realpathSync(turn.cwd!), realpathSync(record.folder));
  assert.deepEqual(
    record.helpers!.map((helper) => {
      const [brief] = readMessages(runOf(w, helper.id));
      return [brief!.from, brief!.to, brief!.text];
    }),
    [
      ["person", "reader", "Read parser A."],
      ["person", "reader", "Read parser B."],
    ],
    "each helper's run starts with its prompt, to the member its name stands for",
  );
  assert.deepEqual(
    thread(w, id).map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "agent"],
      [2, "reader", "agent"],
      [3, "reader-2", "agent"],
      [4, "agent", "done"],
    ],
  );

  const status = await w.sous2("status");
  const lines = status.stdout.trimEnd().split("\n");
  const [readerId, reader2Id] = record.helpers!.map((helper) => helper.id);
  assert.match(lines[0]!, new RegExp(`^${id}\\s+done\\s+A is recursive descent`));
  assert.match(lines[1]!, new RegExp(`^  ${readerId}\\s+done\\s+reader: Parser A is a recursive descent parser\\.`), status.stdout);
  assert.match(lines[2]!, new RegExp(`^  ${reader2Id}\\s+done\\s+reader-2: Parser B is a table-driven parser\\.`), status.stdout);
  assert.equal(lines.length, 3, "the helpers show under their run and nowhere else");
  const one = await w.sous2("status", id);
  assert.match(one.stdout, new RegExp(`helpers:\\n  reader  ${readerId}  done\\n  reader-2  ${reader2Id}  done`));
});

test("a member with helpers: false gets no start tool, and a call to it is refused", async (t) => {
  const w = world(t);
  w.workflow("port", ["---", "team:", "  agent:", "    helpers: false", "    to: [done]", "---", "Port the parser.", ""].join("\n"));
  w.rules([{ match: "^Port the parser\\.$", calls: [startCall("reader", "Read the parser."), handoff("Ported alone.")], answer: "Done." }]);

  const id = await start(w, "port");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported alone.");
  const [turn] = w.turns();
  assert.doesNotMatch(turn!.system!, /mcp__sous__start/);
  assert.equal(turn!.calls![0]!.reply!.isError, true);
  assert.match(turn!.calls![0]!.reply!.text!, /helpers: false/);
  assert.equal(recordOf(w, id).helpers, undefined);
  assert.equal((await w.sous2("status")).stdout.trim().split("\n").length, 1, "no helper run started");
});

test("sous2 stop, resume and discard of a run act on its helpers too", async (t) => {
  const w = world(t);
  const reads = [
    { system: "You are agent,", match: "^Port the parser\\.$", calls: [startCall("reader", "Read the old parser.")], answer: "Started a reader." },
    { system: "You are reader,", match: "^Read the old parser\\.$", hold: "never-made", calls: [], answer: "Reading." },
  ];
  w.rules(reads);
  const id = await start(w, "Port the parser.");
  await w.until("the helper to start its turn", () => {
    const helper = recordOf(w, id).helpers?.[0];
    return helper !== undefined && existsSync(runOf(w, helper.id).record) && recordOf(w, helper.id).pid !== undefined && turnsOf(w.turns(), "agent").length === 1;
  });
  const helperId = recordOf(w, id).helpers![0]!.id;

  const listed = (await w.sous2("status")).stdout.trimEnd().split("\n");
  assert.match(listed[0]!, new RegExp(`^${id}\\s+running`));
  assert.match(listed[1]!, new RegExp(`^  ${helperId}\\s+running\\s+reader: Read the old parser\\.`));

  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(recordOf(w, id).status, "stopped");
  assert.equal(recordOf(w, helperId).status, "stopped", "the stop reached the helper");
  await w.until("the helper's worker to end", () => processes((command) => command.includes(`_worker ${helperId}`)).length === 0, 20_000);

  w.rules([
    { system: "You are reader,", match: "^Continue the task\\.$", calls: [handoff("The old parser reads one line at a time.")], answer: "Done." },
    { system: "You are agent,", match: "^The old parser reads one line at a time\\.$", calls: [handoff("Ported, reading one line at a time.")], answer: "Done." },
  ]);
  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported, reading one line at a time.");
  assert.equal(recordOf(w, helperId).status, "done", "the resume went on with the helper");

  const workers = [recordOf(w, id).pid, recordOf(w, helperId).pid].filter((pid): pid is number => pid !== undefined);
  await w.until("the workers to end", () => workers.every((pid) => !alive(pid)));
  const discarded = await w.sous2("discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.ok(!existsSync(runOf(w, id).dir));
  assert.ok(!existsSync(runOf(w, helperId).dir), "the discard took the helper's run too");
});

test("a helper whose workflow says place: worktree works in a new worktree branched from its starter's folder", async (t) => {
  const w = world(t);
  const seen = join(w.dir, "seen.txt");
  w.workflow("survey", ["---", "place: worktree", "team:", "  surveyor:", "    to: [done]", "---", "Survey the draft.", ""].join("\n"));
  w.rules([
    { system: "You are agent,", match: "^Port the parser\\.$", files: { "draft.txt": "the draft\n" }, run: "git add draft.txt && git commit --quiet -m 'Draft the port'", calls: [], answer: "Drafted." },
    { system: "You are agent,", match: `^${CONTINUE.replace(/\./g, "\\.")}$`, calls: [startCall("survey", "Look at draft.txt.")], answer: "Started a survey." },
    {
      system: "You are surveyor,",
      match: "Look at draft\\.txt\\.$",
      run: `if test -f draft.txt; then echo present > ${JSON.stringify(seen)}; else echo absent > ${JSON.stringify(seen)}; fi`,
      calls: [handoff("The draft reads well.")],
      answer: "Done.",
    },
    { system: "You are agent,", match: "^The draft reads well\\.$", calls: [handoff("Ported from the draft.")], answer: "Done." },
  ]);

  const id = await start(w, "Port the parser.");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported from the draft.");

  const record = recordOf(w, id);
  const helper = recordOf(w, record.helpers![0]!.id);
  assert.equal(helper.place, "worktree");
  assert.notEqual(realpathSync(helper.folder), realpathSync(record.folder));
  assert.equal(w.git(helper.folder, "rev-parse", "--abbrev-ref", "HEAD"), `sous2/${helper.id}`);
  assert.equal(readFileSync(seen, "utf8").trim(), "present", "the helper's worktree has the starter's commit");
  assert.equal(helper.brief, "Survey the draft.\n\nLook at draft.txt.", "the workflow's brief comes first, then the prompt");

  await w.until("the workers to end", () => [record.pid, helper.pid].every((pid) => pid === undefined || !alive(pid)));
  const discarded = await w.sous2("discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.ok(!existsSync(helper.folder), "the discard deleted the helper's worktree");
  assert.equal(w.git(w.projectDir, "branch", "--list", `sous2/${helper.id}`), "");
});
