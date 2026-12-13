// sous mcp (design 10.2): MCP over stdio, one JSON-RPC message per line. A test client starts the
// command, lists the tools, starts a run, waits for it, approves it and reads its artifacts. A
// failed call is a tool result with isError and the API's sentence. The question sous asks about a
// step keeps its text and carries from "sous", and the tools' descriptions say so (decision 107).
// start_run and resume_run take `set` as `sous run --set` and `sous resume --set` do (decision 125).

import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { MCP_TOOLS } from "../src/mcp.js";
import { VERSION } from "./helpers/version.js";
import { handoff, save, world, type World } from "./helpers/world.js";

const NAMES = ["list_workflows", "check_workflow", "start_run", "list_runs", "get_run", "wait_run", "tell_run", "approve_run", "stop_run", "resume_run", "list_artifacts", "read_artifact", "list_triggers", "turn_on_triggers", "turn_off_triggers", "test_trigger", "fire_trigger", "read_trigger_log", "check_connector"];

interface Answer {
  jsonrpc: "2.0";
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
}

/** A client of sous mcp: send writes one message, call sends a request and gives its answer. */
function client(w: World) {
  const child = w.start({}, "mcp");
  const lines: string[] = [];
  const waiting: Array<() => void> = [];
  createInterface({ input: child.stdout! }).on("line", (line) => {
    lines.push(line);
    for (const wake of waiting.splice(0)) wake();
  });
  let err = "";
  child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
  let next = 1;
  const send = (message: Record<string, unknown>) => child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  /** The next line the server writes, parsed. */
  const read = async (): Promise<Answer> => {
    const end = Date.now() + 60_000;
    while (!lines.length) {
      if (Date.now() > end) throw new Error(`sous mcp wrote nothing in 60 s. stderr:\n${err}`);
      await new Promise<void>((wake) => {
        waiting.push(wake);
        setTimeout(wake, 1000);
      });
    }
    return JSON.parse(lines.shift()!) as Answer;
  };
  const call = async (method: string, params: Record<string, unknown> = {}): Promise<Answer> => {
    const id = next++;
    send({ id, method, params });
    const answer = await read();
    assert.equal(answer.id, id, JSON.stringify(answer));
    return answer;
  };
  const tool = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const answer = await call("tools/call", { name, arguments: args });
    assert.equal(answer.error, undefined, JSON.stringify(answer));
    return answer.result as unknown as ToolResult;
  };
  /** A tool's text, after a check that the call worked. */
  const text = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const result = await tool(name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.equal(result.content.length, 1);
    return result.content[0]!.text;
  };
  return { child, send, read, call, tool, text, closed: () => new Promise<number | null>((done) => child.on("close", done)) };
}

const TICKET = `inputs:
  ticket: { type: string, required: true }
steps:
  - id: plan
    prompt: Write the plan for {{ticket}}.
    outputs: { plan.md: The plan., big.txt: A long file. }
  - id: ship
    approval: Ship the plan?
    inputs: [plan/plan.md]
    to: [{ step: implement, name: go }, { step: plan, name: redo }]
  - id: implement
    prompt: Implement the plan.
`;

test("sous mcp answers initialize, ping and tools/list with no server, and names every tool with a schema and a description", async (t) => {
  const w = await world(t);
  const mcp = client(w);
  const init = await mcp.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.deepEqual(init.result, { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "sous", version: VERSION } });
  const other = await mcp.call("initialize", { protocolVersion: "1999-01-01" });
  assert.equal(other.result!.protocolVersion, "2025-11-25");

  // A notification gets no answer: the next line answers the ping.
  mcp.send({ method: "notifications/initialized" });
  assert.deepEqual((await mcp.call("ping")).result, {});
  const listed = await mcp.call("tools/list");
  const tools = (listed.result as { tools: Array<{ name: string; description: string; inputSchema: { type: string; properties: Record<string, { description?: string }>; required?: string[] } }> }).tools;
  assert.deepEqual(
    tools.map((one) => one.name),
    NAMES,
  );
  assert.deepEqual(
    MCP_TOOLS.map((one) => one.name),
    NAMES,
  );
  for (const one of tools) {
    assert.ok(one.description.length > 40, `${one.name} has a description an agent can act on`);
    assert.equal(one.inputSchema.type, "object", one.name);
    for (const [name, property] of Object.entries(one.inputSchema.properties)) assert.ok(property.description, `${one.name}.${name} has a description`);
  }
  const required = Object.fromEntries(tools.map((one) => [one.name, one.inputSchema.required ?? []]));
  assert.deepEqual(required.read_artifact, ["run", "entry", "file"]);
  assert.deepEqual(required.tell_run, ["run", "text"]);
  assert.deepEqual(required.wait_run, ["run"]);

  // The words that say what a call does to a run, as the design has it (6.5, 6.7 and 6.8).
  const byName = Object.fromEntries(tools.map((one) => [one.name, one]));
  const said = (name: string, property?: string) => (property ? byName[name]!.inputSchema.properties[property]!.description : byName[name]!.description);
  assert.equal(
    said("start_run", "hands_off"),
    "True to start a run in which a question gets the reply that nobody is available, and the agent decides itself. The run can still wait for a person: an approval step waits for approve_run, and when a step ends three turns in a row without calling handoff, sous asks what to do and tell_run answers.",
  );
  assert.equal(said("start_run", "project"), "The project folder, as an absolute path. Left out, the folder sous mcp runs in.");
  assert.equal(
    said("list_runs"),
    'Lists the runs as JSON rows, each with its id, its status, its title and what waits. Left out, the project and the status list every run. A wait with from "sous" is the question sous asks the person about a step that ended three turns in a row without calling handoff. Answer it with tell_run.',
  );
  assert.equal(
    said("get_run"),
    'Gives a run as JSON: its status, where each step is, what waits for an answer or an approval, its events and its result. A wait or a question event with from "sous" is the question sous asks the person about a step that ended three turns in a row without calling handoff. Answer it with tell_run.',
  );
  assert.equal(
    said("wait_run"),
    'Waits until the run is done, failed, stopped, interrupted or blocked, or until something in it waits for an answer or an approval, or until the timeout passes. Gives the run\'s status, result, waits, artifacts and scripts as JSON. A wait with from "sous" is the question sous asks the person about a step that ended three turns in a row without calling handoff. Answer it with tell_run.',
  );
  assert.equal(
    said("tell_run"),
    "Answers the question of an entry that asked, or sends a message to an entry at work. The message reaches the agent's running turn at its next tool call. Says which entry got it. A stopped, blocked, failed or interrupted run keeps the message until resume_run.",
  );
  assert.equal(said("tell_run", "entry"), "The entry path, such as build.1. Left out, the one entry at work or asking. With several, the call is refused with their list.");
  assert.equal(said("approve_run", "entry"), "The approval's entry path, such as ship.1. Left out, the approval that waits.");
  assert.equal(said("stop_run"), "Stops a run, as `sous stop` does. Its folder and its sessions stay, and resume_run starts it again.");
  assert.equal(said("resume_run"), "Starts a stopped, failed, interrupted or blocked run again from where it was, as `sous resume` does.");

  const unknown = await mcp.call("nope");
  assert.deepEqual(unknown.error, { code: -32601, message: "sous has no method nope." });
  assert.equal(w.server(), undefined, "no call so far needed the server");
  mcp.child.stdin!.end();
  assert.equal(await mcp.closed(), 0);
});

test("through sous mcp, the question sous asks about a step keeps its text and carries from sous in wait_run, get_run and list_runs, and tell_run answers it", async (t) => {
  const w = await world(t, [
    { match: "^Use SQLite\\.$", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", calls: [] },
  ]);
  w.write(".sous/workflows/store.yaml", "steps:\n  - id: build\n    prompt: Build the store.\n");
  const mcp = client(w);
  await mcp.call("initialize", { protocolVersion: "2025-11-25" });
  const { id } = JSON.parse(await mcp.text("start_run", { project: w.projectDir, workflow: "store", hands_off: true })) as { id: string };

  const text = "build.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.";
  const waited = JSON.parse(await mcp.text("wait_run", { run: id, timeout_seconds: 60 })) as { status: string; waits: unknown[] };
  const view = JSON.parse(await mcp.text("get_run", { run: id })) as { waits: unknown[]; events: Array<{ kind: string; entry: string; text: string; to: string; from?: string; at: string }> };
  const since = view.events.find((event) => event.kind === "question")!.at;
  const wait = { kind: "question", entry: "build.1", text, since, from: "sous", avatar: { shape: "circle", color: "rose" } };
  assert.deepEqual([waited.status, waited.waits], ["waiting", [wait]], "a hands-off run waits for the person on this question");
  assert.deepEqual(view.waits, [wait]);
  assert.deepEqual(
    view.events.filter((event) => event.kind === "question").map((event) => [event.entry, event.text, event.to, event.from]),
    [["build.1", text, "person", "sous"]],
  );
  assert.deepEqual((JSON.parse(await mcp.text("list_runs", { project: w.projectDir })) as Array<{ waits: unknown[] }>).map((row) => row.waits), [[wait]]);

  assert.equal(await mcp.text("tell_run", { run: id, text: "Use SQLite." }), "Sent to build.1.");
  const done = JSON.parse(await mcp.text("wait_run", { run: id })) as { status: string; result: string };
  assert.deepEqual([done.status, done.result], ["done", "Built on SQLite."]);
  mcp.child.stdin!.end();
  assert.equal(await mcp.closed(), 0);
});

const SHIP = `steps:
  - id: plan
    prompt: Write the plan.
  - id: decide
    prompt: Decide on the plan.
  - id: ship
    approval: Ship the plan?
  - id: implement
    prompt: Implement the plan.
`;

test("through sous mcp, start_run and resume_run take set as --set does: each step runs on the model it names, a resume changes the next turn's model, and a bad setting gets the API's refusal", async (t) => {
  const w = await world(t, [
    { match: "Write the plan\\.$", calls: [handoff("Planned.")] },
    { match: "Decide on the plan\\.$", calls: [handoff("Decided.")] },
    { match: "Implement the plan\\.$", calls: [handoff("Implemented.")] },
  ]);
  w.write(".sous/workflows/ship.yaml", SHIP);
  const mcp = client(w);
  await mcp.call("initialize", { protocolVersion: "2025-11-25" });

  // Each tool lists `set` as a list of strings, with the form and the keys it takes.
  const tools = ((await mcp.call("tools/list")).result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> }).tools;
  const set = (name: string) => tools.find((one) => one.name === name)!.inputSchema.properties.set;
  assert.deepEqual(set("start_run"), {
    type: "array",
    items: { type: "string" },
    description:
      "Settings for this run, each as `[<step>.]<key>=<value>`, such as `model=haiku` or `decide.model=sonnet`, as `sous run --set` takes them. The key is model, effort or harness. With no step, a setting reaches every agent step of the workflow and of its parallel steps' branches, and no step of a nested workflow. A harness works only for a step whose agent file names none.",
  });
  assert.deepEqual(set("resume_run"), {
    type: "array",
    items: { type: "string" },
    description: "Settings for the rest of the run, each as `[<step>.]<key>=<value>`, such as `model=haiku` or `decide.effort=high`, as `sous resume --set` takes them. The key is model or effort. A session cannot move to another program, so resume_run takes no harness.",
  });

  // A bad setting gets the words sous run --set gives, and starts nothing.
  const wrong = await mcp.tool("start_run", { project: w.projectDir, workflow: "ship", set: ["effort=extreme"] });
  assert.deepEqual(wrong, { content: [{ type: "text", text: "--set effort=extreme: Claude Code has no effort extreme. It takes low, medium, high, xhigh, max." }], isError: true });
  const notList = await mcp.tool("start_run", { project: w.projectDir, workflow: "ship", set: "model=haiku" });
  assert.deepEqual(notList, { content: [{ type: "text", text: 'start_run takes `set` as a list of strings, such as ["model=haiku"].' }], isError: true });
  assert.deepEqual(JSON.parse(await mcp.text("list_runs", { project: w.projectDir })), [], "no refused call started a run");

  // The later setting wins, as with --set.
  const { id } = JSON.parse(await mcp.text("start_run", { project: w.projectDir, workflow: "ship", set: ["model=haiku", "decide.model=sonnet"] })) as { id: string };
  const waiting = JSON.parse(await mcp.text("wait_run", { run: id })) as { status: string; waits: Array<{ entry: string }> };
  assert.deepEqual([waiting.status, waiting.waits.map((one) => one.entry)], ["waiting", ["ship.1"]]);
  const models = () => w.turns().map((line) => [line.prompt!.split("\n").at(-1), line.model]);
  assert.deepEqual(models(), [
    ["Write the plan.", "haiku"],
    ["Decide on the plan.", "sonnet"],
  ]);

  // A resume's setting changes the model of the next turn, and a harness is refused with the API's words.
  assert.equal(await mcp.text("stop_run", { run: id }), `Run ${id} is stopped.`);
  const harness = await mcp.tool("resume_run", { run: id, set: ["harness=codex"] });
  assert.deepEqual(harness, { content: [{ type: "text", text: "--set harness=codex: a session cannot move to another program, so sous resume takes model and effort only." }], isError: true });
  const badResume = await mcp.tool("resume_run", { run: id, set: [7] });
  assert.deepEqual(badResume, { content: [{ type: "text", text: 'resume_run takes `set` as a list of strings, such as ["model=haiku"].' }], isError: true });
  assert.equal(await mcp.text("resume_run", { run: id, set: ["model=opus"] }), `Run ${id} goes on.`);
  assert.equal((JSON.parse(await mcp.text("wait_run", { run: id })) as { status: string }).status, "waiting");
  assert.equal(await mcp.text("approve_run", { run: id }), "Chose the exit approve at ship.1.");
  const done = JSON.parse(await mcp.text("wait_run", { run: id })) as { status: string; result: string };
  assert.deepEqual([done.status, done.result], ["done", "Implemented."]);
  assert.deepEqual(models(), [
    ["Write the plan.", "haiku"],
    ["Decide on the plan.", "sonnet"],
    ["Implement the plan.", "opus"],
  ]);
  mcp.child.stdin!.end();
  assert.equal(await mcp.closed(), 0);
});

test("through sous mcp, an agent starts a run, waits, approves, waits again and reads the artifacts, and a failed call says why", async (t) => {
  const w = await world(t, [
    {
      match: "Write the plan for",
      calls: [
        save("plan.1", "plan.md", "1. Add the test.\n"),
        { tool: "Bash", args: { command: `mkdir -p ".sous/out/$SOUS_RUN_ID/plan.1" && head -c 210000 /dev/zero | tr '\\0' a > ".sous/out/$SOUS_RUN_ID/plan.1/big.txt"` } },
        handoff("The plan is saved."),
      ],
    },
    { match: "Implement the plan", calls: [handoff("Implemented.")] },
  ]);
  w.write(".sous/workflows/ticket.yaml", TICKET);
  const mcp = client(w);
  await mcp.call("initialize", { protocolVersion: "2025-11-25" });

  const workflows = JSON.parse(await mcp.text("list_workflows", { project: w.projectDir })) as Array<{ name: string; inputs: Array<{ name: string }> }>;
  assert.deepEqual(
    workflows.filter((one) => one.name === "ticket").map((one) => one.inputs.map((input) => input.name)),
    [["ticket"]],
  );
  const checked = JSON.parse(await mcp.text("check_workflow", { name: "ticket" })) as { problems: string[] };
  assert.deepEqual(checked.problems, []);

  const missing = await mcp.tool("start_run", { project: w.projectDir, workflow: "ticket" });
  assert.deepEqual(missing, { content: [{ type: "text", text: "The input ticket is required. Give it as --ticket <value>." }], isError: true });
  const { id } = JSON.parse(await mcp.text("start_run", { project: w.projectDir, workflow: "ticket", inputs: { ticket: "Fix the empty count" }, hands_off: false })) as { id: string };
  assert.match(id, /^\d{8}-\d{6}-[0-9a-f]{4}$/);

  const waited = JSON.parse(await mcp.text("wait_run", { run: id, timeout_seconds: 60 })) as { status: string; waits: Array<{ kind: string; entry: string; exits: string[] }> };
  assert.deepEqual([waited.status, waited.waits.map((one) => [one.kind, one.entry, one.exits])], ["waiting", [["approval", "ship.1", ["go", "redo"]]]]);
  const rows = JSON.parse(await mcp.text("list_runs", { project: w.projectDir, status: "waiting" })) as Array<{ id: string }>;
  assert.deepEqual(
    rows.map((row) => row.id),
    [id],
  );
  const run = JSON.parse(await mcp.text("get_run", { run: id })) as { id: string; frame: { steps: Array<{ id: string; state: string }> } };
  assert.deepEqual(
    run.frame.steps.map((step) => [step.id, step.state]),
    [
      ["plan", "done"],
      ["ship", "waiting"],
      ["implement", "idle"],
    ],
  );

  const wrongExit = await mcp.tool("approve_run", { run: id, exit: "nope" });
  assert.deepEqual(wrongExit, { content: [{ type: "text", text: "The approval ship.1 has no exit named nope. Its exits: go, redo." }], isError: true });
  assert.equal(await mcp.text("approve_run", { run: id, exit: "go", note: "Keep it small." }), "Chose the exit go at ship.1.");
  const done = JSON.parse(await mcp.text("wait_run", { run: id })) as { status: string; result: string };
  assert.deepEqual([done.status, done.result], ["done", "Implemented."]);
  const told = await mcp.tool("tell_run", { run: id, text: "More." });
  assert.deepEqual(told, { content: [{ type: "text", text: `Run ${id} is done, so no step reads a message to it.` }], isError: true });

  const artifacts = JSON.parse(await mcp.text("list_artifacts", { run: id })) as Array<{ entry: string; file: string; bytes: number }>;
  assert.deepEqual(
    artifacts.map((one) => [one.entry, one.file, one.bytes]).sort(),
    [
      ["plan.1", "big.txt", 210000],
      ["plan.1", "plan.md", 17],
    ],
  );
  assert.equal(await mcp.text("read_artifact", { run: id, entry: "plan.1", file: "plan.md" }), "1. Add the test.\n");
  const big = await mcp.text("read_artifact", { run: id, entry: "plan.1", file: "big.txt" });
  assert.equal(big, `${"a".repeat(200_000)}\n\n[sous cut this file at 200,000 of its 210,000 characters.]`);
  const nofile = await mcp.tool("read_artifact", { run: id, entry: "plan.1", file: "nope.md" });
  assert.deepEqual(nofile, { content: [{ type: "text", text: `The entry plan.1 of run ${id} saved no file nope.md.` }], isError: true });
  const norun = await mcp.tool("get_run", { run: "20261210-101500-3f9a" });
  assert.deepEqual(norun, { content: [{ type: "text", text: "There is no run 20261210-101500-3f9a." }], isError: true });
  const notool = await mcp.tool("nope", {});
  assert.deepEqual(notool, { content: [{ type: "text", text: "sous has no tool nope." }], isError: true });
  const noargs = await mcp.tool("get_run", {});
  assert.deepEqual(noargs, { content: [{ type: "text", text: "get_run needs `run`, the run's id." }], isError: true });

  const stopped = await mcp.tool("stop_run", { run: id });
  assert.deepEqual(stopped, { content: [{ type: "text", text: `Run ${id} is done.` }] });
  mcp.child.stdin!.end();
  assert.equal(await mcp.closed(), 0);
});
