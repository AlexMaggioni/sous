// sous mcp (design 10.2): an MCP server over stdio, one JSON-RPC message per line, for an outside
// agent, such as one added with `claude mcp add sous -- sous mcp`. It answers initialize, ping,
// tools/list and tools/call. Each tool is one or two calls of the API through the SDK's client,
// which starts the server at the first tool call. A failed call is a tool result with isError and
// the API's sentence.

import { createInterface } from "node:readline";
import type { DeliveryJson, RunView, ShownStatus, StartRequest, TriggerTestRequest, TriggersSwitch } from "@sous-run/sdk";
import type { Client } from "@sous-run/sdk/node";
import { noArguments, parse } from "./args.js";
import { approved, resumed, stopped, told } from "./control.js";
import { checkRequest } from "./files.js";
import { agentEntry, client, VERSION } from "./home.js";
import { waitFor, type Command } from "./runs.js";
import { waitResult } from "./show.js";

/** The protocol versions sous speaks, newest first. A client that asks for another gets the first. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** The most characters read_artifact gives of a file. */
const CUT = 200_000;
/** wait_run's timeout when the call gives none, and the most it takes, in seconds. */
const WAIT_SECONDS = 60;
const WAIT_MOST = 600;

interface Property {
  type: "string" | "number" | "boolean" | "object" | "array";
  description: string;
  enum?: string[];
  additionalProperties?: { type: "string" };
  items?: { type: "string" };
}

/** A tool as tools/list gives it. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, Property>; required?: string[]; additionalProperties: false };
}

const RUN: Property = { type: "string", description: "The run's id, such as 20261210-101500-3f9a, as start_run or list_runs gave it." };
const PROJECT: Property = { type: "string", description: "The project folder, as an absolute path. Left out, the folder sous mcp runs in." };
const TRIGGER: Property = { type: "string", description: "The trigger's name, as list_triggers gives it." };
const NAMES: Property = { type: "array", items: { type: "string" }, description: "The triggers' names, as list_triggers gives them." };
const ALL = (what: string): Property => ({ type: "boolean", description: `True for ${what}, in place of names.` });
const DELIVERY_ID: Property = { type: "string", description: "The id of a saved delivery of the trigger. Left out, with no delivery, a tick of the minute now for a clock trigger, else the trigger's latest saved delivery." };
const DELIVERY: Property = { type: "object", description: "A delivery given whole, in the shape of the triggers design 4.1, in place of delivery_id." };
const STATUSES = ["queued", "running", "waiting", "done", "failed", "stopped", "interrupted", "blocked"];

/** `set` of start_run and resume_run, the settings of design 4.4 as `--set` gives them (decision 125). */
const settings = (description: string): Property => ({ type: "array", items: { type: "string" }, description });
const START_SET = settings(
  "Settings for this run, each as `[<step>.]<key>=<value>`, such as `model=haiku` or `decide.model=sonnet`, as `sous run --set` takes them. The key is model, effort or harness. With no step, a setting reaches every agent step of the workflow and of its parallel steps' branches, and no step of a nested workflow. A harness works only for a step whose agent file names none.",
);
const RESUME_SET = settings(
  "Settings for the rest of the run, each as `[<step>.]<key>=<value>`, such as `model=haiku` or `decide.effort=high`, as `sous resume --set` takes them. The key is model or effort. A session cannot move to another program, so resume_run takes no harness.",
);

/** What the mark from "sous" means, for the tools whose answers carry it (decision 107). */
const fromSous = (what: string): string =>
  `${what} with from "sous" is the question sous asks the person about a step that ended three turns in a row without calling handoff. Answer it with tell_run.`;

const tool = (name: string, description: string, properties: Record<string, Property>, required: string[] = []): Tool => ({
  name,
  description,
  inputSchema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false },
});

/** The tools of design 10.2, in its order, then the trigger calls and check_connector of the triggers design 10. */
export const MCP_TOOLS: Tool[] = [
  tool("list_workflows", "Lists the workflows a run in the project can use, as JSON: each with its name, its file, its description and its inputs. Start one with start_run.", { project: PROJECT }),
  tool(
    "check_workflow",
    "Checks a workflow or an agent file, by its name or its path, and gives its problems and warnings as JSON. A workflow with a problem does not start.",
    { project: PROJECT, name: { type: "string", description: "The workflow's or the agent's name, such as ticket, or the file's path from the project." } },
    ["name"],
  ),
  tool(
    "start_run",
    "Starts a run in the background and gives its id as JSON, with `queued: {ahead}` when the run waits for a slot behind other runs of its project. Give `workflow` with its `inputs`, or a `prompt` for one agent with an `agent` if you name one. Then call wait_run.",
    {
      project: PROJECT,
      workflow: { type: "string", description: "The workflow's name, as list_workflows gives it, or its file's path." },
      inputs: { type: "object", description: "The workflow's inputs, by name, such as { \"ticket\": \"Fix the empty count\" }.", additionalProperties: { type: "string" } },
      prompt: { type: "string", description: "The task for one agent, when no workflow is named." },
      agent: { type: "string", description: "The agent that takes the prompt, by its name. Left out, the default agent of the settings, or a plain session when none is set." },
      hands_off: {
        type: "boolean",
        description: "True to start a run in which a question gets the reply that nobody is available, and the agent decides itself. The run can still wait for a person: an approval step waits for approve_run, and when a step ends three turns in a row without calling handoff, sous asks what to do and tell_run answers.",
      },
      set: START_SET,
    },
  ),
  tool(
    "list_runs",
    `Lists the runs as JSON rows, each with its id, its status, its title and what waits. Left out, the project and the status list every run. ${fromSous("A wait")}`,
    { project: { type: "string", description: "Only the runs of this project folder, as an absolute path." }, status: { type: "string", description: "Only the runs with this status.", enum: STATUSES } },
  ),
  tool("get_run", `Gives a run as JSON: its status, where each step is, what waits for an answer or an approval, its events and its result. ${fromSous("A wait or a question event")}`, { run: RUN }, ["run"]),
  tool(
    "wait_run",
    `Waits until the run is done, failed, stopped, interrupted or blocked, or until something in it waits for an answer or an approval, or until the timeout passes. Gives the run's status, result, waits, artifacts and scripts as JSON. ${fromSous("A wait")}`,
    { run: RUN, timeout_seconds: { type: "number", description: `The most seconds to wait. Left out, ${WAIT_SECONDS}. At most ${WAIT_MOST}. When the timeout passes, the status is the run's status then, such as running or queued.` } },
    ["run"],
  ),
  tool(
    "tell_run",
    "Answers the question of an entry that asked, or sends a message to an entry at work. The message reaches the agent's running turn at its next tool call. Says which entry got it. A stopped, blocked, failed or interrupted run keeps the message until resume_run.",
    {
      run: RUN,
      text: { type: "string", description: "The answer or the message." },
      entry: { type: "string", description: "The entry path, such as build.1. Left out, the one entry at work or asking. With several, the call is refused with their list." },
    },
    ["run", "text"],
  ),
  tool(
    "approve_run",
    "Picks an exit of the approval that waits, with a note for the step it goes to. Says which exit it chose. wait_run lists the exits of each approval.",
    {
      run: RUN,
      exit: { type: "string", description: "The exit's name. Left out, the approval's first exit." },
      note: { type: "string", description: "A note for the step the exit goes to." },
      entry: { type: "string", description: "The approval's entry path, such as ship.1. Left out, the approval that waits." },
    },
    ["run"],
  ),
  tool("stop_run", "Stops a run, as `sous stop` does. Its folder and its sessions stay, and resume_run starts it again.", { run: RUN }, ["run"]),
  tool("resume_run", "Starts a stopped, failed, interrupted or blocked run again from where it was, as `sous resume` does.", { run: RUN, set: RESUME_SET }, ["run"]),
  tool("list_artifacts", "Lists the files the run's steps saved, as JSON: each with its entry, its file name, its path and its size in bytes.", { run: RUN }, ["run"]),
  tool(
    "read_artifact",
    `Gives the text of a file a step of the run saved. A file over ${CUT.toLocaleString("en-US")} characters is cut, and the text says so.`,
    { run: RUN, entry: { type: "string", description: "The entry that saved it, such as plan.1, as list_artifacts gives it." }, file: { type: "string", description: "The file's name, such as plan.md." } },
    ["run", "entry", "file"],
  ),
  tool(
    "list_triggers",
    "Lists the triggers of the project's .sous/triggers.yaml as JSON: each with its source, whether it is on on this machine, its workflow, its problem, the webhook address of a trigger that takes webhooks, the next minute of a clock and its last line in the delivery log.",
    { project: PROJECT },
  ),
  tool("turn_on_triggers", "Turns triggers of the project on for this machine, as `sous trigger on` does, and gives the names it turned on as JSON.", { project: PROJECT, names: NAMES, all: ALL("every trigger of the project's file") }),
  tool("turn_off_triggers", "Turns triggers of the project off, as `sous trigger off` does, and gives the names that were on as JSON.", { project: PROJECT, names: NAMES, all: ALL("every trigger of the project that is on") }),
  tool(
    "test_trigger",
    "Shows what a delivery would do, as JSON: the outcome, why a check stops it, the workflow, the inputs, the remote and the branch the run would start from, its title and each empty path. Starts nothing and writes nothing.",
    { project: PROJECT, trigger: TRIGGER, delivery_id: DELIVERY_ID, delivery: DELIVERY },
    ["trigger"],
  ),
  tool(
    "fire_trigger",
    "Takes a delivery through every check now, as `sous trigger fire` does, and gives the line it wrote in the delivery log as JSON, with the run it started. A clock trigger takes a tick of the minute now.",
    { project: PROJECT, trigger: TRIGGER, delivery_id: DELIVERY_ID, delivery: DELIVERY },
    ["trigger"],
  ),
  tool(
    "read_trigger_log",
    "Gives the delivery log of the project as JSON, newest last: each line with its time, its trigger, its delivery, its outcome, why, and the run it made with that run's status now.",
    { project: PROJECT, trigger: { type: "string", description: "Only the lines of the trigger of this name." }, limit: { type: "number", description: "The most lines, the newest. Left out, 50." } },
  ),
  tool(
    "check_connector",
    "Runs the conformance kit on a connector folder and its recordings, as `sous connector check` does, and gives the kit's report as JSON: ok, each check with its number, rule and status, each case with its status, and each failure. A slow connector can take minutes.",
    { path: { type: "string", description: "The connector folder, as an absolute path: a package.json whose sousConnector names the entry, and a recordings folder." } },
    ["path"],
  ),
];

/** What each tool's argument is, for the sentence of an argument a call left out. */
const NEEDS: Record<string, string> = { path: "the connector folder as an absolute path", trigger: "the trigger's name", run: "the run's id", text: "the message", entry: "the entry path", file: "the file's name", name: "the workflow's name" };

/** A call that went wrong in a way the agent can fix: its sentence is the tool's result. */
class Refused extends Error {}

type Args = Record<string, unknown>;

/** The string argument `key`, or undefined when it is left out. */
function maybe(name: string, args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Refused(`${name} takes \`${key}\` as a string.`);
  return value;
}

/** The string argument `key`, which the tool needs. */
function need(name: string, args: Args, key: string): string {
  const value = maybe(name, args, key);
  if (value === undefined || value === "") throw new Refused(`${name} needs \`${key}\`, ${NEEDS[key] ?? "a value"}.`);
  return value;
}

/** The settings of `set`, each as `--set` gives it, or none when the call leaves it out. The API checks each one. */
function setsOf(name: string, args: Args): string[] {
  const value = args.set;
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new Refused(`${name} takes \`set\` as a list of strings, such as ["model=haiku"].`);
  return value as string[];
}

/** What start_run asks the API to start. */
function startOf(args: Args, project: string): StartRequest {
  const workflow = maybe("start_run", args, "workflow");
  const prompt = maybe("start_run", args, "prompt");
  const agent = maybe("start_run", args, "agent");
  if ((workflow === undefined) === (prompt === undefined)) throw new Refused("start_run takes `workflow` or `prompt`, and not both.");
  const sets = setsOf("start_run", args);
  const base = { project, ...(sets.length ? { set: sets } : {}), ...(args.hands_off === true ? { handsOff: true } : {}) };
  if (prompt !== undefined) return { ...base, prompt, ...(agent !== undefined ? { agent } : {}) };
  if (agent !== undefined) throw new Refused("start_run takes `agent` with a prompt, and a workflow names its own agents.");
  const given = args.inputs ?? {};
  if (typeof given !== "object" || Array.isArray(given)) throw new Refused("start_run takes `inputs` as an object of names and values.");
  const inputs = Object.fromEntries(Object.entries(given as Args).map(([key, value]) => [key, String(value)]));
  return { ...base, workflow: workflow!, inputs };
}

/** What turn_on_triggers and turn_off_triggers ask: the names, or all. */
function switchOf(name: string, args: Args, project: string): TriggersSwitch {
  const names = args.names;
  if (names !== undefined && names !== null && (!Array.isArray(names) || !names.every((item) => typeof item === "string"))) throw new Refused(`${name} takes \`names\` as a list of strings.`);
  if (Array.isArray(names) && args.all === true) throw new Refused(`${name} takes \`names\` or \`all\`, not both.`);
  return { project, ...(Array.isArray(names) ? { names: names as string[] } : {}), ...(args.all === true ? { all: true } : {}) };
}

/** What test_trigger and fire_trigger ask: the trigger, and its delivery by its id, given whole, or none. */
function replayOf(name: string, args: Args, project: string): TriggerTestRequest {
  const id = maybe(name, args, "delivery_id");
  const given = args.delivery;
  if (given !== undefined && given !== null && (typeof given !== "object" || Array.isArray(given))) throw new Refused(`${name} takes \`delivery\` as an object.`);
  if (id !== undefined && given) throw new Refused(`${name} takes \`delivery_id\` or \`delivery\`, and not both.`);
  const delivery = id ?? (given ? (given as DeliveryJson) : undefined);
  return { project, name: need(name, args, "trigger"), ...(delivery !== undefined ? { delivery } : {}) };
}

/** wait_run's answer: the result of design 7.5, with each exit of a wait by its name. */
function waited(view: RunView) {
  const result = waitResult(view);
  return { ...result, waits: result.waits.map((wait) => ({ ...wait, ...(wait.exits ? { exits: wait.exits.map((exit) => exit.name) } : {}) })) };
}

/** A file's text, cut at CUT characters with a line that says so. */
function cut(text: string): string {
  if (text.length <= CUT) return text;
  return `${text.slice(0, CUT)}\n\n[sous cut this file at ${CUT.toLocaleString("en-US")} of its ${text.length.toLocaleString("en-US")} characters.]`;
}

const asJson = (value: unknown) => JSON.stringify(value);

/** The text of a tool's result. Throws a Refused or the API's error when the call fails. */
async function callTool(sous: () => Promise<Client>, name: string, args: Args): Promise<string> {
  const project = maybe(name, args, "project") ?? process.cwd();
  switch (name) {
    case "list_workflows":
      return asJson((await (await sous()).catalog({ project })).workflows);
    case "check_workflow":
      return asJson(await (await sous()).check(checkRequest(project, need(name, args, "name"))));
    case "start_run":
      return asJson(await (await sous()).runs.start(startOf(args, project)));
    case "list_runs": {
      const status = maybe(name, args, "status") as ShownStatus | undefined;
      const only = maybe(name, args, "project");
      return asJson(await (await sous()).runs.list({ ...(only !== undefined ? { project: only } : {}), ...(status !== undefined ? { status } : {}) }));
    }
    case "get_run":
      return asJson(await (await sous()).runs.get(need(name, args, "run")));
    case "wait_run": {
      const run = need(name, args, "run");
      const given = args.timeout_seconds ?? WAIT_SECONDS;
      if (typeof given !== "number" || !(given >= 0)) throw new Refused("wait_run takes `timeout_seconds` as a number of seconds.");
      return asJson(waited(await waitFor(await sous(), run, Math.min(given, WAIT_MOST) * 1000)));
    }
    case "tell_run": {
      const run = need(name, args, "run");
      const entry = maybe(name, args, "entry");
      const by = agentEntry(run);
      return told(await sous(), run, { text: need(name, args, "text"), ...(entry !== undefined ? { entry } : {}), ...(by !== undefined ? { by } : {}) });
    }
    case "approve_run": {
      const run = need(name, args, "run");
      const [entry, exit, note] = ["entry", "exit", "note"].map((key) => maybe(name, args, key));
      return approved(await sous(), run, { ...(entry !== undefined ? { entry } : {}), ...(exit !== undefined ? { exit } : {}), ...(note !== undefined ? { note } : {}) });
    }
    case "stop_run":
      return stopped(await sous(), need(name, args, "run"));
    case "resume_run": {
      const run = need(name, args, "run");
      return resumed(await sous(), run, setsOf(name, args));
    }
    case "list_artifacts":
      return asJson(await (await sous()).artifacts.list(need(name, args, "run")));
    case "read_artifact": {
      const run = need(name, args, "run");
      const { data } = await (await sous()).artifacts.read(run, { entry: need(name, args, "entry"), file: need(name, args, "file") });
      return cut(new TextDecoder().decode(data));
    }
    case "list_triggers":
      return asJson(await (await sous()).triggers.list({ project }));
    case "turn_on_triggers":
      return asJson(await (await sous()).triggers.on(switchOf(name, args, project)));
    case "turn_off_triggers":
      return asJson(await (await sous()).triggers.off(switchOf(name, args, project)));
    case "test_trigger":
      return asJson(await (await sous()).triggers.test(replayOf(name, args, project)));
    case "fire_trigger":
      return asJson(await (await sous()).triggers.fire(replayOf(name, args, project)));
    case "read_trigger_log": {
      const trigger = maybe(name, args, "trigger");
      const limit = args.limit;
      if (limit !== undefined && limit !== null && typeof limit !== "number") throw new Refused(`${name} takes \`limit\` as a number.`);
      return asJson(await (await sous()).triggers.log({ project, ...(trigger !== undefined ? { trigger } : {}), ...(typeof limit === "number" ? { limit } : {}) }));
    }
    case "check_connector":
      return asJson(await (await sous()).triggers.checkConnector({ path: need(name, args, "path") }));
    default:
      throw new Refused(`sous has no tool ${name}.`);
  }
}

type Answer = { result: unknown } | { error: { code: number; message: string } };

/** The answer to one request. */
async function answer(sous: () => Promise<Client>, method: string, params: Args): Promise<Answer> {
  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
      return { result: { protocolVersion: asked, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "sous", version: VERSION } } };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: MCP_TOOLS } };
    case "tools/call": {
      const args = (typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}) as Args;
      try {
        return { result: { content: [{ type: "text", text: await callTool(sous, String(params.name), args) }] } };
      } catch (error) {
        return { result: { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true } };
      }
    }
    default:
      return { error: { code: -32601, message: `sous has no method ${method}.` } };
  }
}

/** mcp: reads one JSON-RPC message per line on stdin and writes each answer as one line, until stdin ends. */
export const mcp: Command = async (args) => {
  noArguments(parse(args, {}), "mcp");
  // The server starts at the first call that needs it. A failed start is tried again at the next.
  let started: Promise<Client> | undefined;
  const sous = () => (started ??= client().catch((error: unknown) => ((started = undefined), Promise.reject(error))));
  const write = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const pending = new Set<Promise<void>>();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: { id?: string | number | null; method?: unknown; params?: unknown };
    try {
      message = JSON.parse(line) as typeof message;
    } catch {
      write({ id: null, error: { code: -32700, message: "The line is not JSON." } });
      continue;
    }
    if (typeof message !== "object" || message === null || Array.isArray(message) || typeof message.method !== "string") {
      // An answer from the client, or a line that is no request, gets no answer.
      continue;
    }
    const { id, method } = message;
    const params = (typeof message.params === "object" && message.params !== null ? message.params : {}) as Args;
    // A notification has no id and gets no answer.
    if (id === undefined) continue;
    // Each request is answered when its call ends, so a wait_run does not hold up the others.
    const one = answer(sous, method, params).then((reply) => void write({ id, ...reply }));
    pending.add(one);
    void one.finally(() => pending.delete(one));
  }
  await Promise.all(pending);
  return 0;
};
