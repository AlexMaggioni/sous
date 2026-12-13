// The permission mode of each session the engine starts (decision 127), on the fakes with a real
// worker process: a step's, a helper's and the overseer's session run in bypassPermissions on
// Claude Code and in agent-full-access on Codex, so no permission prompt, classifier or reviewer
// stops a call. sous's own hook still refuses a call outside a step's tool list in that mode.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, handoff, promptOf, repliesOf, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

/** What each program's session starts with, as modeOf gives it. */
const WANTED = {
  claude: { flags: ["--permission-mode=bypassPermissions", "--allow-dangerously-skip-permissions"], setLater: null },
  codex: { approvalPolicy: "never", sandboxPolicy: "dangerFullAccess" },
};

/**
 * The mode of a turn's session. On Claude Code: the flags that carry it, and the mode a later
 * request set, as the adapter does with auto mode. On Codex: the turn's approval policy and sandbox.
 */
function modeOf(line: FakeLine) {
  if (line.program === "codex") return { approvalPolicy: line.approvalPolicy, sandboxPolicy: line.sandboxPolicy };
  const argv = line.argv as string[];
  return { flags: argv.filter((arg) => arg.startsWith("--permission-mode") || arg === "--allow-dangerously-skip-permissions"), setLater: line.permissionMode ?? null };
}

/** The one turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string): FakeLine {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

/** A call of the tool start. */
const start = (name: string, prompt: string, more: Record<string, unknown> = {}): FakeCallRule => ({ tool: "start", args: { name, prompt, ...more } });

test("a step's session runs in bypassPermissions on Claude Code and in agent-full-access on Codex", async (t) => {
  const w = world(t, [
    { match: "Write the draft\\.$", program: "claude", calls: [handoff("Drafted.")] },
    { match: "Review the draft\\.$", program: "codex", calls: [handoff("Reviewed.")] },
  ]);
  const p = plan("draft-review", [agent("draft", "Write the draft.", { exits: [exit("review")] }), agent("review", "Review the draft.", { harness: "codex" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(modeOf(turnOf(w, "Write the draft.")), WANTED.claude);
  assert.deepEqual(modeOf(turnOf(w, "Review the draft.")), WANTED.codex);
});

test("a helper's session runs in bypassPermissions on Claude Code and in agent-full-access on Codex", async (t) => {
  const w = world(t, [
    { match: "^Continue, or call handoff", calls: [handoff("Both reported.")] },
    { match: "No helper of yours still works", calls: [handoff("Both reported.")] },
    { match: "is done\\.", calls: [] },
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), start("critic", "Read the tests.", { set: ["harness=codex"] })] },
    { match: "Find the parser\\.$", program: "claude", calls: [handoff("Found it.")] },
    { match: "Read the tests\\.$", program: "codex", calls: [handoff("Read them.")] },
  ]);
  const p = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: { mode: "on", max: 8, depth: 2 } })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(
    repliesOf(turnOf(w, "Implement the ticket.").calls).map(([accepted]) => accepted),
    [true, true],
    "both helpers started",
  );
  assert.deepEqual(modeOf(turnOf(w, "Find the parser.")), WANTED.claude);
  assert.deepEqual(modeOf(turnOf(w, "Read the tests.")), WANTED.codex);
});

for (const harness of ["claude", "codex"] as const) {
  test(`the overseer's session on ${harness === "claude" ? "Claude Code" : "Codex"} runs in ${harness === "claude" ? "bypassPermissions" : "agent-full-access"}`, async (t) => {
    const w = world(t, [
      { match: "^The overseer answered", calls: [handoff("Built on SQLite.")] },
      { match: "asks this question", program: harness, calls: [handoff("Use SQLite.")] },
      { match: "Build the store\\.$", program: "claude", calls: [ask("Which database should I use?")] },
    ]);
    const overseer = { harness, avatar: { shape: "circle" as const, color: "sage" as const } };
    const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer });
    assert.equal(await w.settled(id), "done");
    const overseeing = w.turns().filter((line) => line.prompt!.includes("asks this question"));
    assert.equal(overseeing.length, 1, "one turn of the overseer");
    assert.equal(overseeing[0]!.program, harness);
    assert.deepEqual(modeOf(overseeing[0]!), WANTED[harness]);
  });
}

test("sous's hook still refuses a call outside a step's allow list while the step's session runs in bypassPermissions", async (t) => {
  const w = world(t, [{ match: "Read the code\\.$", calls: [{ tool: "Bash", args: { command: "touch made.txt" } }, handoff("Read it.")] }]);
  const p = plan("one", [agent("read", "Read the code.", { settings: { tools: { allow: ["Read"] } } })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const line = turnOf(w, "Read the code.");
  assert.deepEqual(modeOf(line), WANTED.claude);
  assert.deepEqual(line.calls![0]!.reply, { refused: "PreToolUse:Bash hook error: Bash is not on the step's allow list." });
  assert.equal(existsSync(join(w.record(id).folder, "made.txt")), false, "the refused command did not run");
});
