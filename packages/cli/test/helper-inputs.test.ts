// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: the tool start takes a workflow's inputs in
// `inputs`, and the path of a workflow file in `name`, read from the member's folder. `prompt` is
// optional for a workflow. A call start cannot act on is refused with isError and starts nothing.
// The helper's record keeps its team, so a resume never reads the file again.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openEndpoint } from "../src/endpoint.js";
import { firstStarts, handoff, processes, recordOf, repliesOf, runOf, start, startCall, turnsOf, workflowText, world } from "./helpers/world.js";

const TICKET = workflowText(["inputs:", "  ticket: { required: true }", "  test: { default: unit }", "team:", "  fixer:", "    to: [done]"], "Fix {{ticket}} with {{test}} tests.");

test("the tool start lists name, prompt, inputs, set, place and why, and needs only name", async (t) => {
  const endpoint = await openEndpoint();
  t.after(() => endpoint.close());
  const answer = async () => ({ text: "", accepted: true });
  const { url, token } = endpoint.session({ handoff: answer, start: answer });
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const { result } = (await response.json()) as { result: { tools: Array<{ name: string; description: string; inputSchema: unknown }> } };
  const tool = result.tools.find((one) => one.name === "start");
  assert.ok(tool, "the member has the start tool");
  assert.equal(
    tool.description,
    "Start a helper: a plain session, an agent, a saved workflow, or a workflow file you wrote for this task. It answers at once with the helper's name and run id, and the helper works on its own meanwhile. Its result, its failure and its questions come to you as messages from it. To wait for them, end your turn without a handoff.",
  );
  assert.deepEqual(tool.inputSchema, {
    type: "object",
    properties: {
      name: { type: "string", description: "A saved workflow, an agent, the path of a workflow file that ends in .md, or a name of your choosing for a plain session." },
      prompt: { type: "string", description: "The helper's task, with all it needs to know and what to send back. A workflow gets it after its brief, and may go without." },
      inputs: { type: "object", additionalProperties: { type: "string" }, description: 'A workflow\'s inputs, such as {"ticket": "TK-142"}.' },
      set: {
        type: "array",
        items: { type: "string" },
        description: "Settings, each as <member>.<key>=<value>, or <key>=<value> for a helper of one member. The keys are model, effort and harness. sous catalog lists the values.",
      },
      place: {
        type: "string",
        enum: ["worktree", "folder"],
        description: "worktree gives the helper a new git worktree and branch made from your last commit. folder is your own folder. Left out, the helper shares your folder unless its workflow says worktree.",
      },
      why: { type: "string", description: "One line for the person: why this helper, and why this shape." },
    },
    required: ["name"],
    additionalProperties: false,
  });
});

test("a member starts a saved workflow with a required input and no prompt, and the helper's brief and record hold the values", async (t) => {
  const w = world(t);
  w.workflow("ticket", TICKET);
  w.rules([
    { system: "You are agent,", match: "^Fix the ticket\\.$", calls: [startCall({ name: "ticket", inputs: { ticket: "TK-142" } })], answer: "Started." },
    { system: "You are fixer,", match: "^Fix TK-142 with unit tests\\.$", calls: [handoff("Fixed TK-142.")], answer: "Done." },
    { system: "You are agent,", match: "^Fixed TK-142\\.$", calls: [handoff("TK-142 is fixed.")], answer: "Done." },
  ]);

  const id = await start(w, "Fix the ticket.");
  const [call] = await firstStarts(w, "agent");
  assert.notEqual(call?.reply?.isError, true, call?.reply?.text);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "TK-142 is fixed.");

  const record = recordOf(w, id);
  assert.deepEqual(
    record.helpers?.map((helper) => helper.name),
    ["ticket"],
  );
  const helper = recordOf(w, record.helpers![0]!.id);
  assert.deepEqual(helper.inputs, { ticket: "TK-142", test: "unit" }, "the given input and the default");
  assert.equal(helper.brief, "Fix TK-142 with unit tests.", "with no prompt, the brief is the workflow's alone");
  assert.deepEqual(helper.workflow, { name: "ticket", file: join(record.projectDir, ".sous", "workflows", "ticket.md") });
  assert.equal(helper.status, "done");
});

test("a member starts a team from a workflow file in a temp folder, by its absolute path", async (t) => {
  const w = world(t);
  const file = join(mkdtempSync(join(w.dir, "scratch-")), "fix-loop.md");
  writeFileSync(file, workflowText(["start: builder", "team:", "  builder:", "    to: [reviewer]", "  reviewer:", "    to: [builder, done]"], "Fix the loop in parse.ts."));
  w.rules([
    { system: "You are agent,", match: "^Fix the parser\\.$", calls: [startCall({ name: file, prompt: "The loop never ends on empty input." })], answer: "Started." },
    { system: "You are builder,", match: "The loop never ends on empty input\\.$", calls: [handoff("Built the fix.", "reviewer")], answer: "Done." },
    { system: "You are reviewer,", match: "^Built the fix\\.$", calls: [handoff("The loop ends on empty input now.", "done")], answer: "Done." },
    { system: "You are agent,", match: "^The loop ends on empty input now\\.$", calls: [handoff("Fixed.")], answer: "Done." },
  ]);

  const id = await start(w, "Fix the parser.");
  const [call] = await firstStarts(w, "agent");
  assert.notEqual(call?.reply?.isError, true, call?.reply?.text);
  assert.match(call!.reply!.text!, /^Started the helper fix-loop\b/, "the helper is named after the file");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Fixed.");

  const record = recordOf(w, id);
  assert.deepEqual(
    record.helpers?.map((helper) => helper.name),
    ["fix-loop"],
  );
  const helper = recordOf(w, record.helpers![0]!.id);
  assert.deepEqual(Object.keys(helper.team.members), ["builder", "reviewer"]);
  assert.equal(helper.team.start, "builder");
  assert.deepEqual(helper.workflow, { name: "fix-loop", file });
  assert.equal(helper.brief, "Fix the loop in parse.ts.\n\nThe loop never ends on empty input.", "the file's brief comes first, then the prompt");
  assert.equal(realpathSync(helper.folder), realpathSync(record.folder), "the helper shares its starter's folder");
  assert.equal(turnsOf(w.turns(), "reviewer").length, 1);
});

test("a path that does not start with / is read from the member's folder, and the file's name key names the helper", async (t) => {
  const w = world(t);
  const pair = workflowText(["name: pair-review", "team:", "  checker:", "    to: [done]"], "Check the pair.");
  w.rules([
    {
      system: "You are agent,",
      match: "^Review the pair\\.$",
      calls: [{ tool: "Write", args: { file_path: "team/pair.md", content: pair } }, startCall({ name: "team/pair.md" })],
      answer: "Started.",
    },
    { system: "You are checker,", match: "^Check the pair\\.$", calls: [handoff("The pair is fine.")], answer: "Done." },
    { system: "You are agent,", match: "^The pair is fine\\.$", calls: [handoff("Reviewed.")], answer: "Done." },
  ]);

  const id = await start(w, "Review the pair.");
  const record = recordOf(w, id);
  assert.notEqual(realpathSync(record.folder), realpathSync(record.projectDir), "the member's folder is not the worker's");
  const [call] = await firstStarts(w, "agent");
  assert.notEqual(call?.reply?.isError, true, call?.reply?.text);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Reviewed.");

  const helpers = recordOf(w, id).helpers;
  assert.deepEqual(
    helpers?.map((helper) => helper.name),
    ["pair-review"],
  );
  const helper = recordOf(w, helpers![0]!.id);
  assert.deepEqual(helper.workflow, { name: "pair-review", file: join(record.folder, "team", "pair.md") });
  assert.equal(helper.brief, "Check the pair.");
});

test("a missing input and an unknown input come back with the workflow's inputs, and start nothing", async (t) => {
  const w = world(t);
  w.workflow("ticket", TICKET);
  w.workflow("pair", workflowText(["inputs:", "  left: { required: true }", "  right: { required: true }", "team:", "  checker:", "    to: [done]"], "Compare {{left}} with {{right}}."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Fix the ticket\\.$",
      calls: [
        startCall({ name: "ticket" }),
        startCall({ name: "ticket", inputs: { ticket: "TK-142", tikcet: "TK-143" } }),
        startCall({ name: "pair", prompt: "Compare them." }),
        handoff("Nothing started."),
      ],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Fix the ticket.");
  const calls = await firstStarts(w, "agent");
  const workflows = join(recordOf(w, id).projectDir, ".sous", "workflows");
  assert.deepEqual(repliesOf(calls), [
    [true, `The helper ticket did not start: ${join(workflows, "ticket.md")}: The input ticket is required. Give it as --ticket <value>. In start, give it in inputs.`],
    [true, `The helper ticket did not start: ${join(workflows, "ticket.md")}: ticket has no input tikcet. Its inputs: ticket, test.`],
    [
      true,
      `The helper pair did not start: ${join(workflows, "pair.md")}: The input left is required. Give it as --left <value>. The input right is required. Give it as --right <value>. In start, give them in inputs.`,
    ],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Nothing started.", ended.stderr);
  assert.equal(recordOf(w, id).helpers, undefined, "no helper entry");
  assert.equal((await w.sous("status")).stdout.trim().split("\n").length, 1, "no helper run");
});

test("inputs on an agent or a plain session are refused with the saved workflows", async (t) => {
  const w = world(t);
  w.workflow("ticket", TICKET);
  w.workflow("build-ticket", workflowText(["team:", "  builder:", "    to: [done]"], "Build the ticket."));
  w.agent("reader", "You read code.\n");
  w.rules([
    {
      system: "You are agent,",
      match: "^Read the parser\\.$",
      calls: [
        startCall({ name: "reader", prompt: "Read parse.ts.", inputs: { ticket: "TK-142" } }),
        startCall({ name: "scout", prompt: "Look around.", inputs: { area: "parser" } }),
        handoff("Nothing started."),
      ],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Read the parser.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, "reader is no workflow, so it takes no inputs. The workflows are: build-ticket, ticket."],
    [true, "scout is no workflow, so it takes no inputs. The workflows are: build-ticket, ticket."],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Nothing started.", ended.stderr);
  assert.equal(recordOf(w, id).helpers, undefined, "no helper entry");
  assert.equal((await w.sous("status")).stdout.trim().split("\n").length, 1, "no helper run");
});

test("a start call with an input start lacks, a bad name, no task, a missing file or inputs that are not strings is refused, and starts nothing", async (t) => {
  const w = world(t);
  w.agent("reader", "You read code.\n");
  const read = { name: "reader", prompt: "Read parse.ts." };
  w.rules([
    {
      system: "You are agent,",
      match: "^Read the parser\\.$",
      calls: [
        startCall({ ...read, model: "haiku" }),
        startCall({ ...read, effort: "low" }),
        startCall({ ...read, harness: "codex" }),
        startCall({ ...read, task: "Read it." }),
        startCall({ name: "reader" }),
        startCall({ name: "scout" }),
        startCall({ name: "read me", prompt: "Read parse.ts." }),
        startCall({ name: "missing/loop.md" }),
        startCall({ ...read, inputs: { ticket: 142 } }),
        startCall({ ...read, inputs: "ticket=TK-142" }),
        startCall({ name: "scout", prompt: "Look around.", inputs: { area: "parser" } }),
        handoff("Nothing started."),
      ],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Read the parser.");
  const calls = await firstStarts(w, "agent");
  const unknown = (key: string) => `start has no input ${key}. Its inputs are name, prompt, set, inputs, place and why.`;
  const nameIt = "Name the helper in `name`, with letters, digits, dashes and underscores, or give the path of a workflow file that ends in .md. A plain session or an agent also needs its task in `prompt`.";
  const strings = 'Give `inputs` as an object of strings, such as {"ticket": "TK-142"}.';
  assert.deepEqual(repliesOf(calls), [
    [true, `${unknown("model")} Put a model in set, as "model=<name>".`],
    [true, `${unknown("effort")} Put an effort in set, as "effort=<level>".`],
    [true, `${unknown("harness")} Put a harness in set, as "harness=<name>".`],
    [true, unknown("task")],
    [true, nameIt],
    [true, nameIt],
    [true, nameIt],
    [true, `There is no workflow file ${join(recordOf(w, id).folder, "missing", "loop.md")}.`],
    [true, strings],
    [true, strings],
    [true, "scout is no workflow, so it takes no inputs. There are no saved workflows."],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Nothing started.", ended.stderr);
  assert.equal(recordOf(w, id).helpers, undefined, "no helper entry");
  assert.equal((await w.sous("status")).stdout.trim().split("\n").length, 1, "no helper run");
});

test("a resume after the workflow file is deleted brings the same team back from the helper's record", async (t) => {
  const w = world(t);
  const scratch = mkdtempSync(join(w.dir, "scratch-"));
  const file = join(scratch, "build-review.md");
  writeFileSync(file, workflowText(["start: builder", "team:", "  builder:", "    to: [reviewer]", "  reviewer:", "    to: [done]"], "Build the parser."));
  w.rules([
    { system: "You are agent,", match: "^Port the parser\\.$", calls: [startCall({ name: file })], answer: "Started." },
    { system: "You are builder,", match: "^Build the parser\\.$", hold: "never-made", calls: [], answer: "Building." },
  ]);

  const id = await start(w, "Port the parser.");
  const [call] = await firstStarts(w, "agent");
  assert.notEqual(call?.reply?.isError, true, call?.reply?.text);
  await w.until("the helper's worker to start", () => {
    const helper = recordOf(w, id).helpers?.[0];
    return helper !== undefined && existsSync(runOf(w, helper.id).record) && recordOf(w, helper.id).pid !== undefined;
  });
  const helperId = recordOf(w, id).helpers![0]!.id;

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  await w.until("the helper's worker to end", () => processes((command) => command.includes(`_worker ${helperId}`)).length === 0, 20_000);
  rmSync(scratch, { recursive: true });

  w.rules([
    { system: "You are builder,", match: "^(Build the parser|Continue the task)\\.$", calls: [handoff("Built.", "reviewer")], answer: "Done." },
    { system: "You are reviewer,", match: "^Built\\.$", calls: [handoff("Reviewed the build.", "done")], answer: "Done." },
    { system: "You are agent,", match: "^Reviewed the build\\.$", calls: [handoff("Ported.")], answer: "Done." },
  ]);
  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported.");

  assert.ok(!existsSync(file));
  const helper = recordOf(w, helperId);
  assert.equal(helper.status, "done");
  assert.deepEqual(Object.keys(helper.team.members), ["builder", "reviewer"]);
  assert.deepEqual(helper.workflow, { name: "build-review", file });
  assert.equal(turnsOf(w.turns(), "reviewer").length, 1, "the file's second member ran after the resume");
});
