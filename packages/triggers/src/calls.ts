// The calls of the triggers part under /api/v1/triggers (triggers design 10): list, on, off,
// test, fire, log and check-connector. Their types live in the sdk's triggers.ts.

import { isAbsolute } from "node:path";
import { checkDelivery, type Delivery } from "@sous-run/connector";
import { runKit } from "@sous-run/connector/kit";
import {
  type Client,
  type ConnectorReport,
  type DeliveryJson,
  SousError,
  type TriggerLogLine,
  type TriggerLogView,
  type TriggerRow,
  type TriggerTest,
  type TriggerTestRequest,
  type TriggersSwitch,
} from "@sous-run/sdk";
import { minuteOf, tickOf } from "./clock.js";
import { npmPackage } from "./connector-entry.js";
import { next } from "./cron.js";
import type { Trigger, TriggerFile } from "./file.js";
import { projectHash, triggerKey } from "./home.js";
import { installConnector } from "./install.js";
import { busy } from "./items.js";
import { check, type Pipeline } from "./pipeline.js";
import type { ProjectFiles } from "./projects.js";
import { realProject } from "./projects.js";
import type { Received } from "./receive.js";
import { type Place, runRequest } from "./request.js";
import type { OnEntry, Store } from "./store.js";
import type { HookCall } from "./webhook.js";

/** What the calls work with. */
export interface Context {
  client: Client;
  /** The sous home. */
  home: string;
  store: Store;
  files: ProjectFiles;
  pipeline: Pipeline;
  now: () => Date;
  /** The server's address, which a webhook's address starts with. */
  url: string;
  /** The named secrets of ~/.sous/secrets.env, read at each call, or why the file cannot be read. */
  secrets: () => { secrets: Record<string, string> } | { problem: string };
  /** Hands a connector trigger's webhook to its connector's receive, as receive.ts says. */
  receive: (place: Place, trigger: Trigger, call: HookCall, on: string) => Promise<Received>;
}

/** A call the part refuses, with its status and sentence. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The real path of the project a call names, or a refusal. */
function projectOf(value: unknown): string {
  const real = realProject(value);
  if ("problem" in real) throw new Refusal(400, real.problem);
  return real.project;
}

/** A project's file, refused when it has a problem. */
function readable(context: Context, project: string): TriggerFile {
  const file = context.files.of(project);
  if (file.problems.length) throw new Refusal(400, `${project}/.sous/triggers.yaml has a problem: ${file.problems.join(" ")}`);
  return file;
}

/** The trigger of that name in a project's file, or a refusal. */
function triggerOf(file: TriggerFile, project: string, name: unknown): Trigger {
  const trigger = file.triggers.find((one) => one.name === name);
  if (!trigger) throw new Refusal(400, `${project}/.sous/triggers.yaml has no trigger ${JSON.stringify(name)}.`);
  return trigger;
}

/**
 * GET /triggers?project=: each trigger of the project's file. A file with problems that names no
 * trigger, such as one that does not read as YAML, is refused with its problems. A file with
 * problems that still names triggers gives the problems on each row. A trigger that takes
 * webhooks, by takesWebhooks, gives its address.
 */
function list(context: Context, query: URLSearchParams): TriggerRow[] {
  const project = projectOf(query.get("project") ?? undefined);
  const file = context.files.of(project);
  if (!file.triggers.length) readable(context, project);
  const on = new Set(context.store.on().filter((entry) => entry.project === project).map((entry) => entry.trigger));
  const last = new Map<string, TriggerLogLine>();
  for (const line of context.store.lines()) if (line.project === project) last.set(line.trigger, line);
  const problem = file.problems.join(" ");
  return file.triggers.map((trigger) => {
    const row: TriggerRow = { name: trigger.name, source: trigger.source, on: on.has(trigger.name) };
    if (trigger.workflow) row.workflow = trigger.workflow;
    if (trigger.clock) row.clock = trigger.clock;
    if (takesWebhooks(trigger)) row.address = `${context.url}/hooks/${projectHash(project)}/${trigger.name}`;
    if (trigger.cron && row.on && !problem) {
      const minute = next(trigger.cron, context.now());
      if (minute) row.next = minute.toISOString();
    }
    if (problem) row.problem = problem;
    const line = last.get(trigger.name);
    if (line) row.last = line;
    return row;
  });
}

/**
 * Whether a trigger takes webhooks at its address, design 4.2: the generic webhook, and a
 * connector trigger without poll, whose webhooks go to its connector's receive. The hook hands
 * those to receive whatever verbs the connector lists, so this does not read the connector.
 */
function takesWebhooks(trigger: Trigger): boolean {
  return trigger.webhook !== undefined || (trigger.connector !== undefined && trigger.poll === undefined);
}

/** The names a switch names: its names, or every one of `all` when it says all. */
function namesOf(body: TriggersSwitch, all: string[]): string[] {
  if (body.all === true) return all;
  if (Array.isArray(body.names) && body.names.length && body.names.every((name) => typeof name === "string")) return body.names;
  throw new Refusal(400, "The call needs names, the triggers' names, or all: true.");
}

/** The connectors a trigger runs: its source's, and its report's when that is a connector. */
export function connectorsOf(trigger: Trigger): string[] {
  const report = trigger.report?.to;
  return [trigger.connector, report === "source" || report === "none" ? undefined : report].filter((one): one is string => one !== undefined);
}

/**
 * POST /triggers/on: installs the npm connectors the named triggers run, whose folders lack them,
 * then turns the triggers on, keeping the time of one already on. A failed install refuses the
 * call with its sentence, and turns no trigger on.
 */
async function turnOn(context: Context, body: TriggersSwitch): Promise<{ names: string[] }> {
  const project = projectOf(body.project);
  const file = readable(context, project);
  const names = namesOf(body, file.triggers.map((trigger) => trigger.name));
  const unknown = names.filter((name) => !file.triggers.some((trigger) => trigger.name === name));
  if (unknown.length) throw new Refusal(400, `${project}/.sous/triggers.yaml has no trigger ${unknown.join(", ")}.`);
  const settings = new Set(file.triggers.filter((trigger) => names.includes(trigger.name)).flatMap(connectorsOf).filter((setting) => npmPackage(setting)));
  for (const setting of settings) {
    try {
      await installConnector({ home: context.home, setting });
    } catch (error) {
      throw new Refusal(400, (error as Error).message);
    }
  }
  const entries = context.store.on();
  const added: OnEntry[] = names
    .filter((name) => !entries.some((entry) => entry.project === project && entry.trigger === name))
    .map((name) => ({ project, trigger: name, at: context.now().toISOString() }));
  if (added.length) context.store.setOn([...entries, ...added]);
  return { names };
}

/** POST /triggers/off: turns triggers off, and answers the names that were on. */
function turnOff(context: Context, body: TriggersSwitch): { names: string[] } {
  const real = realProject(body.project);
  const project = "project" in real ? real.project : body.project;
  if (typeof project !== "string" || !project) throw new Refusal(400, "The call needs project, the project folder.");
  const entries = context.store.on();
  const onHere = entries.filter((entry) => entry.project === project).map((entry) => entry.trigger);
  const names = namesOf(body, onHere);
  const named = "project" in real ? context.files.of(project).triggers.map((trigger) => trigger.name) : [];
  const unknown = names.filter((name) => !onHere.includes(name) && !named.includes(name));
  if (unknown.length) throw new Refusal(400, `${project} has no trigger ${unknown.join(", ")}.`);
  const off = onHere.filter((name) => names.includes(name));
  if (off.length) context.store.setOn(entries.filter((entry) => !(entry.project === project && off.includes(entry.trigger))));
  return { names: off };
}

/** The delivery a test or a fire names: a saved id, a delivery given whole, or none. */
function deliveryOf(context: Context, place: Place, trigger: Trigger, given: TriggerTestRequest["delivery"]): Delivery {
  const saved = () => context.store.saved(triggerKey(place.hash, trigger.name));
  if (typeof given === "string") {
    const found = saved().find((one) => one.id === given);
    if (!found) throw new Refusal(400, `${trigger.name} has no saved delivery ${given}.`);
    return found;
  }
  if (given !== undefined) {
    const problems = checkDelivery(given);
    if (problems.length) throw new Refusal(400, `The delivery does not read: ${problems.join(" ")}`);
    return given as unknown as Delivery;
  }
  if (trigger.source === "clock") return tickOf(trigger.name, minuteOf(context.now()));
  const latest = saved().at(-1);
  if (!latest) throw new Refusal(400, `${trigger.name} has no saved delivery yet. Give one whole.`);
  return latest;
}

/** The trigger, its place and the delivery a test or a fire names. */
function replayOf(context: Context, body: TriggerTestRequest): { place: Place; trigger: Trigger; delivery: Delivery } {
  if (!isMap(body)) throw new Refusal(400, "The call needs a JSON object.");
  const project = projectOf(body.project);
  const trigger = triggerOf(readable(context, project), project, body.name);
  const place = { project, hash: projectHash(project) };
  return { place, trigger, delivery: deliveryOf(context, place, trigger, body.delivery) };
}

/**
 * POST /triggers/test: what the delivery would do, as a fire would take it, so the duplicate
 * check does not apply. It asks the API whether the item is busy. It starts nothing and writes
 * nothing.
 */
async function test(context: Context, body: TriggerTestRequest): Promise<TriggerTest> {
  const { place, trigger, delivery } = replayOf(context, body);
  const stop = check(trigger, delivery, {}) ?? (await busy(context.client, context.store, triggerKey(place.hash, trigger.name), delivery.item));
  const { request, empty } = runRequest({ ...place, trigger, delivery });
  const shown: TriggerTest = { outcome: stop?.outcome ?? "started", delivery: delivery as unknown as DeliveryJson, workflow: request.workflow, inputs: request.inputs ?? {}, remote: trigger.remote, title: request.title!, empty };
  if (stop) shown.why = stop.why;
  if (request.from?.branch) shown.branch = request.from.branch;
  return shown;
}

/** POST /triggers/fire: takes the delivery through every check now, under a fresh id. */
async function fire(context: Context, body: TriggerTestRequest): Promise<TriggerLogLine> {
  const { place, trigger, delivery } = replayOf(context, body);
  const fired = { ...delivery, id: `${delivery.id}~fire-${context.now().getTime()}` };
  return context.pipeline.take(place, trigger, fired, { replay: true });
}

/** The most lines GET /triggers/log gives, and how many runs it reads at once. */
const MOST_LINES = 500;
const READS_AT_ONCE = 8;

/** A log line with its run's status now, `gone` when the server has no such run. */
async function withStatus(context: Context, line: TriggerLogLine): Promise<TriggerLogView> {
  if (!line.run) return line;
  try {
    return { ...line, status: (await context.client.runs.get(line.run)).status };
  } catch (error) {
    return error instanceof SousError && error.status === 404 ? { ...line, status: "gone" } : line;
  }
}

/** GET /triggers/log: at most 500 lines, newest last, with each run's status now, read 8 at a time. */
async function log(context: Context, query: URLSearchParams): Promise<TriggerLogView[]> {
  const asked = query.get("project");
  const real = asked === null ? undefined : realProject(asked);
  const project = real && "project" in real ? real.project : asked;
  const trigger = query.get("trigger");
  const limit = Number(query.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1) throw new Refusal(400, `limit is ${query.get("limit")}, and it must be a whole number of at least 1.`);
  const lines = context.store
    .lines()
    .filter((line) => (project === null || line.project === project) && (trigger === null || line.trigger === trigger))
    .slice(-Math.min(limit, MOST_LINES));
  const shown: TriggerLogView[] = [];
  for (let start = 0; start < lines.length; start += READS_AT_ONCE) {
    shown.push(...(await Promise.all(lines.slice(start, start + READS_AT_ONCE).map((line) => withStatus(context, line)))));
  }
  return shown;
}

/**
 * POST /triggers/check-connector: runs the conformance kit on the folder of `path` and answers its
 * report as it is. A body other than { path } with an absolute path is a 400. A folder the kit
 * cannot read is no 400: the report says why, with ok false. The kit keeps its own time limit per
 * call of the connector, so a slow connector makes a long call, and nothing here cuts it short.
 */
async function checkConnector(body: unknown): Promise<ConnectorReport> {
  if (!isMap(body)) throw new Refusal(400, "The call needs a JSON object.");
  const other = Object.keys(body).find((key) => key !== "path");
  if (other !== undefined) throw new Refusal(400, `The call takes path only, and it has ${other}.`);
  const needs = "The call needs path, the connector folder as an absolute path";
  if (typeof body.path !== "string" || !body.path) throw new Refusal(400, `${needs}.`);
  if (!isAbsolute(body.path)) throw new Refusal(400, `${needs}, and ${JSON.stringify(body.path)} is not absolute.`);
  return runKit({ folder: body.path });
}

/** Answers a call of the part: `parts` is the path after /triggers. */
export async function answer(context: Context, call: { method: string; parts: string[]; query: URLSearchParams; body: unknown }): Promise<{ status: number; json: unknown }> {
  const route = `${call.method} ${call.parts.join("/")}`;
  const body = call.body as TriggersSwitch & TriggerTestRequest;
  try {
    if (route === "GET ") return { status: 200, json: list(context, call.query) };
    if (route === "POST on") return { status: 200, json: await turnOn(context, body) };
    if (route === "POST off") return { status: 200, json: turnOff(context, body) };
    if (route === "POST test") return { status: 200, json: await test(context, body) };
    if (route === "POST fire") return { status: 200, json: await fire(context, body) };
    if (route === "GET log") return { status: 200, json: await log(context, call.query) };
    if (route === "POST check-connector") return { status: 200, json: await checkConnector(call.body) };
    return { status: 404, json: { error: `The triggers part has no call ${call.method} /triggers/${call.parts.join("/")}.` } };
  } catch (error) {
    if (error instanceof Refusal) return { status: error.status, json: { error: error.message } };
    throw error;
  }
}
