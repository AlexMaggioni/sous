// Stage 2 of docs/features/dynamic-workflows/DESIGN.md, sections 5.3 and 5.8: --set on sous run and
// sous resume takes the grammar of `set`, [<member>.]<key>=<value>, with harness as a key on sous
// run, and the model check against the list the program gives. The form with no member sets a run
// of one member, and leaves out the overseer sous adds. A workflow member's `harness: codex` line
// runs it on Codex. sous resume refuses a harness, since a session cannot move to another program.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, start, turnsOf, workflowText, world, type World } from "./helpers/world.js";

const FAKE_CLAUDE_MODELS = "default, sonnet, opus, haiku";

/** Each turn of the member as [program, model, effort]. */
const settingsOf = (w: World, member: string) => turnsOf(w.turns(), member).map((turn) => [turn.program, turn.model, turn.effort]);

/** What sous printed and gave, for a refusal: [code, stdout, stderr]. */
const shown = (result: { code: number; stdout: string; stderr: string }) => [result.code, result.stdout, result.stderr];

test("sous run --set in the form with no member runs the one member on the harness, model and effort set", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  const ran = await runToEnd(w, "--set", "harness=codex", "--set", "model=gpt-fake", "--set", "effort=low", "Port the parser.");
  assert.equal(ran.status, "done");
  assert.deepEqual(settingsOf(w, "agent"), [["codex", "gpt-fake", "low"]]);
  const record = recordOf(w, ran.id);
  assert.deepEqual(record.agents.agent, { program: "codex" });
  const member = record.team.members.agent!;
  assert.deepEqual([member.harness, member.model, member.effort], ["codex", "gpt-fake", "low"]);
});

test("sous run --set leaves out the overseer it adds, so the form with no member still sets the one member", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  w.agent("lead", "---\nname: lead\n---\nYou answer the team's questions.\n");
  const ran = await runToEnd(w, "--overseer", "lead", "--set", "model=opus", "--set", "effort=max", "Port the parser.");
  assert.equal(ran.status, "done");
  assert.deepEqual(settingsOf(w, "agent"), [["claude", "opus", "max"]]);
  assert.equal(recordOf(w, ran.id).team.members.overseer?.model, undefined, "the overseer keeps its own model");
});

test("sous run --set refuses a model the program does not list, and the form with no member on a run of two, before a run starts", async (t) => {
  const w = world(t);
  assert.deepEqual(shown(await w.sous("run", "--set", "model=gpt-9", "Port the parser.")), [
    2,
    "",
    `sous: --set model=gpt-9: Claude Code has no model gpt-9. It lists: ${FAKE_CLAUDE_MODELS}.\n`,
  ]);
  assert.deepEqual(shown(await w.sous("run", "--set", "harness=codex", "--set", "model=opus", "Port the parser.")), [
    2,
    "",
    "sous: --set model=opus: Codex has no model opus. It lists: gpt-fake.\n",
  ]);
  assert.deepEqual(shown(await w.sous("run", "--team", "writer,editor", "--set", "model=opus", "Write the notes.")), [
    2,
    "",
    "sous: --set model=opus: the run has 2 members, so name one, such as writer.model=opus. Its members: writer, editor.\n",
  ]);
  assert.match((await w.sous("status")).stdout, /No runs yet/, "no run started");
  assert.equal(w.log().length, 0, "no turn ran");
});

test("a member's harness: codex line in a workflow runs it on Codex under sous run", async (t) => {
  const w = world(t, [
    { system: "You are builder,", match: "Build it\\.$", calls: [handoff("Built.", "reviewer")], answer: "Done." },
    { system: "You are reviewer,", match: "Built\\.$", calls: [handoff("Reviewed.", "done")], answer: "Done." },
  ]);
  w.workflow("pair", workflowText(["start: builder", "team:", "  builder:", "    harness: codex", "    to: [reviewer]", "  reviewer:", "    to: [done]"], "Build it."));
  const ran = await runToEnd(w, "pair");
  assert.deepEqual([ran.status, ran.result], ["done", "Reviewed."]);
  assert.deepEqual(settingsOf(w, "builder"), [["codex", "gpt-fake", null]]);
  assert.deepEqual(settingsOf(w, "reviewer"), [["claude", null, null]]);
  assert.deepEqual(recordOf(w, ran.id).agents.builder, { program: "codex" });
});

test("sous resume --set refuses a harness and a model the program does not list, and takes the form with no member", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  assert.equal((await w.sous("stop", id)).code, 0);

  assert.deepEqual(shown(await w.sous("resume", id, "--set", "agent.harness=codex")), [
    2,
    "",
    "sous: --set agent.harness=codex: a session cannot move to another program, so sous resume takes model and effort only.\n",
  ]);
  assert.deepEqual(shown(await w.sous("resume", id, "--set", "model=gpt-9")), [2, "", `sous: --set model=gpt-9: Claude Code has no model gpt-9. It lists: ${FAKE_CLAUDE_MODELS}.\n`]);
  assert.equal(recordOf(w, id).status, "stopped", "a refused resume starts nothing");

  const resumed = await w.sous("resume", id, "--set", "model=opus");
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal((await w.sous("wait", id)).code, 0);
  assert.deepEqual(settingsOf(w, "agent"), [
    ["claude", null, null],
    ["claude", "opus", null],
  ]);
});
