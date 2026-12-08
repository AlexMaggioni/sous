// Stage 2 of docs/features/dynamic-workflows/DESIGN.md: `set` on the tool start writes the model,
// effort and harness of the helper's members, in the short form for a helper of one member, and a
// `harness: codex` line in a workflow file runs a plain member on Codex. sous checks what a starter
// sets at the call, against the list the program gives, so a model the program does not list
// starts nothing and leaves no helper behind. The reply to a call that worked names the helper's
// run, what it runs with each member's harness, model and effort, and where it works (5.2).

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { firstHelper, firstStarts, handoff, recordOf, repliesOf, start, startCall, startedNothing, startedText, workflowText, world, type World } from "./helpers/world.js";

/** Each turn of the member as [program, model, effort]. An agent file's text comes before "You are <member>," in its system text. */
const settingsOf = (w: World, member: string) =>
  w
    .turns()
    .filter((turn) => turn.system?.includes(`You are ${member},`))
    .map((turn) => [turn.program, turn.model, turn.effort]);

const FAKE_CLAUDE_MODELS = "default, sonnet, opus, haiku";

test("a plain session runs on the harness, model and effort its starter set in the short form", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Ask Codex\\.$", calls: [startCall({ name: "p-codex", prompt: "Propose a cache.", set: ["harness=codex", "model=gpt-fake", "effort=high"] })], answer: "Started." },
    { system: "You are p-codex,", match: "Propose a cache\\.$", calls: [handoff("Cache it by key.")], answer: "Done." },
    { system: "You are agent,", match: "Cache it by key\\.$", calls: [handoff("Proposed.")], answer: "Done." },
  ]);

  const id = await start(w, "Ask Codex.");
  const [call] = await firstStarts(w, "agent");
  const helper = firstHelper(w, id, call);
  assert.deepEqual(repliesOf([call!]), [
    [false, startedText("p-codex", helper.id, "a plain session on Codex, gpt-fake, high, since no workflow or agent is named p-codex.", `It shares your folder ${recordOf(w, id).folder}.`)],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Proposed.", ended.stderr);
  assert.deepEqual(settingsOf(w, "p-codex"), [["codex", "gpt-fake", "high"]]);
  const record = recordOf(w, helper.id);
  assert.deepEqual(record.agents["p-codex"], { program: "codex" }, "the record keeps the program the session runs on");
  const member = record.team.members["p-codex"]!;
  assert.deepEqual([member.harness, member.model, member.effort], ["codex", "gpt-fake", "high"]);
});

test("each member of a workflow file runs on what its starter set for it, over the file's own lines", async (t) => {
  const w = world(t);
  const file = join(mkdtempSync(join(w.dir, "scratch-")), "fix-loop.md");
  writeFileSync(file, workflowText(["start: builder", "team:", "  builder:", "    model: sonnet", "    to: [reviewer]", "  reviewer:", "    to: [builder, done]"], "Fix the loop in parse.ts."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Fix the parser\\.$",
      calls: [startCall({ name: file, set: ["builder.model=opus", "builder.effort=low", "reviewer.harness=codex"] })],
      answer: "Started.",
    },
    { system: "You are builder,", match: "Fix the loop in parse\\.ts\\.$", calls: [handoff("Built the fix.", "reviewer")], answer: "Done." },
    { system: "You are reviewer,", match: "Built the fix\\.$", calls: [handoff("The loop ends now.", "done")], answer: "Done." },
    { system: "You are agent,", match: "The loop ends now\\.$", calls: [handoff("Fixed.")], answer: "Done." },
  ]);

  const id = await start(w, "Fix the parser.");
  const [call] = await firstStarts(w, "agent");
  const helper = firstHelper(w, id, call);
  assert.deepEqual(repliesOf([call!]), [
    [
      false,
      startedText("fix-loop", helper.id, `the workflow file ${file} with 2 members, builder (Claude Code, opus, low) and reviewer (Codex).`, `It shares your folder ${recordOf(w, id).folder}.`),
    ],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Fixed.", ended.stderr);
  assert.deepEqual(settingsOf(w, "builder"), [["claude", "opus", "low"]]);
  assert.deepEqual(settingsOf(w, "reviewer"), [["codex", "gpt-fake", null]], "Codex runs its own default model, since nobody set one");
});

test("an agent runs on the model and effort its starter set, over its file's", async (t) => {
  const w = world(t);
  w.agent("implementer", "---\nname: implementer\nmodel: sonnet\neffort: low\n---\nYou write code that passes the tests.\n");
  w.rules([
    { system: "You are agent,", match: "^Build it\\.$", calls: [startCall({ name: "implementer", prompt: "Write parse.ts.", set: ["model=haiku", "effort=max"] })], answer: "Started." },
    { system: "You are implementer,", match: "Write parse\\.ts\\.$", calls: [handoff("Wrote parse.ts.")], answer: "Done." },
    { system: "You are agent,", match: "Wrote parse\\.ts\\.$", calls: [handoff("Built.")], answer: "Done." },
  ]);

  const id = await start(w, "Build it.");
  const [call] = await firstStarts(w, "agent");
  const helper = firstHelper(w, id, call);
  assert.deepEqual(repliesOf([call!]), [[false, startedText("implementer", helper.id, "the agent implementer on Claude Code, haiku, max.", `It shares your folder ${recordOf(w, id).folder}.`)]]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Built.", ended.stderr);
  assert.deepEqual(settingsOf(w, "implementer"), [["claude", "haiku", "max"]]);
});

test("a member with harness: codex in a saved workflow runs on Codex, and the reply shows each member's harness, model and effort", async (t) => {
  const w = world(t);
  w.agent("implementer", "---\nname: implementer\nmodel: sonnet\n---\nYou write code that passes the tests.\n");
  w.workflow(
    "ticket",
    workflowText(
      ["start: implementer", "team:", "  implementer:", "    to: [reviewer]", "  reviewer:", "    harness: codex", "    to: [verifier]", "  verifier:", "    to: [done]"],
      "Implement the ticket, then review and verify it.",
    ),
  );
  w.rules([
    { system: "You are agent,", match: "^Ship the ticket\\.$", calls: [startCall({ name: "ticket", prompt: "The ticket is TK-142." })], answer: "Started." },
    { system: "You are implementer,", match: "TK-142\\.$", calls: [handoff("Implemented TK-142.", "reviewer")], answer: "Done." },
    { system: "You are reviewer,", match: "Implemented TK-142\\.$", calls: [handoff("Reviewed TK-142.", "verifier")], answer: "Done." },
    { system: "You are verifier,", match: "Reviewed TK-142\\.$", calls: [handoff("TK-142 passes.", "done")], answer: "Done." },
    { system: "You are agent,", match: "TK-142 passes\\.$", calls: [handoff("Shipped.")], answer: "Done." },
  ]);

  const id = await start(w, "Ship the ticket.");
  const [call] = await firstStarts(w, "agent");
  const helper = firstHelper(w, id, call);
  assert.deepEqual(repliesOf([call!]), [
    [
      false,
      startedText(
        "ticket",
        helper.id,
        "the workflow ticket with 3 members, implementer (Claude Code, sonnet), reviewer (Codex) and verifier (Claude Code).",
        `It shares your folder ${recordOf(w, id).folder}.`,
      ),
    ],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Shipped.", ended.stderr);
  assert.deepEqual(settingsOf(w, "implementer"), [["claude", "sonnet", null]]);
  assert.deepEqual(settingsOf(w, "reviewer"), [["codex", "gpt-fake", null]]);
  assert.deepEqual(settingsOf(w, "verifier"), [["claude", null, null]]);
});

test("sous check names a harness that is not claude or codex, and a harness line on a member with an agent file", async (t) => {
  const w = world(t);
  w.agent("reviewer", "---\nname: reviewer\n---\nYou review diffs.\n");
  w.workflow("pair", workflowText(["start: builder", "team:", "  builder:", "    harness: gemini", "    to: [reviewer]", "  reviewer:", "    harness: codex", "    to: [done]"], "Build and review."));
  const checked = await w.sous("check", "pair");
  assert.equal(checked.code, 1, checked.stdout + checked.stderr);
  const reviewerFile = join(w.projectDir, ".claude", "agents", "reviewer.md");
  assert.deepEqual(checked.stdout.trim().split("\n"), [
    `${join(w.projectDir, ".sous", "workflows", "pair.md")} has 2 problems:`,
    "- `harness` of builder must be claude or codex.",
    `- \`harness\` of reviewer: reviewer is the agent file ${reviewerFile}, which runs on Claude Code. Only a member with no agent file takes a harness.`,
  ]);
});

test("a model the program does not list is refused at the call, as is each other wrong setting, and nothing starts", async (t) => {
  const w = world(t);
  w.agent("implementer", "---\nname: implementer\n---\nYou write code that passes the tests.\n");
  w.workflow("pair", workflowText(["start: builder", "team:", "  builder:", "    to: [reviewer]", "  reviewer:", "    to: [done]"], "Build and review."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Get proposals\\.$",
      calls: [
        startCall({ name: "p-claude", prompt: "Propose a cache.", set: ["model=gpt-fake"] }),
        startCall({ name: "p-codex", prompt: "Propose a cache.", set: ["harness=codex", "model=opus"] }),
        startCall({ name: "p-codex", prompt: "Propose a cache.", set: ["model=opus", "harness=codex"] }),
        startCall({ name: "pair", set: ["model=opus"] }),
        startCall({ name: "pair", set: ["reviwer.model=opus"] }),
        startCall({ name: "implementer", prompt: "Write parse.ts.", set: ["harness=codex"] }),
        startCall({ name: "p-opus", prompt: "Propose a cache.", set: "model=opus" }),
        handoff("Nothing started."),
      ],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Get proposals.");
  const implementer = join(w.projectDir, ".claude", "agents", "implementer.md");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `set model=gpt-fake: Claude Code has no model gpt-fake. It lists: ${FAKE_CLAUDE_MODELS}.`],
    [true, "set model=opus: Codex has no model opus. It lists: gpt-fake."],
    [true, "set model=opus: Codex has no model opus. It lists: gpt-fake."],
    [true, "set model=opus: the helper has 2 members, so name one, such as builder.model=opus. Its members: builder, reviewer."],
    [true, "set reviwer.model=opus: the helper has no member reviwer. Its members: builder, reviewer."],
    [true, `set harness=codex: implementer is the agent file ${implementer}, which runs on Claude Code. Only a member with no agent file takes a harness.`],
    [true, '`set` takes a list of settings, each as [<member>.]<key>=<value>, such as ["model=opus"].'],
  ]);
  await startedNothing(w, id);
});

test("a harness that is not ready here is refused with its problem, and the reply names the harnesses that are", async (t) => {
  const w = world(t);
  const config = homePaths(w.home).config;
  const missing = join(w.dir, "no-codex");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), codexPath: missing }));
  w.rules([
    {
      system: "You are agent,",
      match: "^Ask Codex\\.$",
      calls: [startCall({ name: "p-codex", prompt: "Propose a cache.", set: ["harness=codex"] }), handoff("Nothing started.")],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Ask Codex.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `set harness=codex: Codex is not ready on this machine: codexPath in ${config} is ${missing}, which is not a program file. Point it at Codex, or remove it. Ready: claude.`],
  ]);
  await startedNothing(w, id);
});
