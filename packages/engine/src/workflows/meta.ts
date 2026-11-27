// A workflow's inputs, outputs and description live in its meta:
//
//   export const meta = {
//     name: "ticket",
//     description: "Implement a ticket, review it, verify it",
//     inputs: { ticket: { type: "string", description: "What to build", required: true },
//               tries: { type: "number", default: 3 } },
//     outputs: { summary: "What was built" },
//     schema: { type: "object", required: ["branch"] }, // the shape of the workflow's result
//     place: "worktree",
//     concurrency: 2,
//     startedBy: "people",   // or "anyone", the default: agents may start it too
//     timeout: "2h",          // the running steps stop and the run pauses after this long
//     maxAgents: 200,         // the run fails at its 201st agent, code or checkpoint call
//     maxNestingDepth: 3,     // workflow() may nest 3 levels deep
//     schedule: "0 9 * * 1-5", // the service starts it on this cron; or { cron, inputs }
//     on: { source: "github-pr", watch: { repo: "acme/api" } }, // an outside event starts it
//   }
//
// `sous run ticket --ticket "Add a --json flag"` turns the flags into the run's args.
// workflowExtras reads these fields from the parsed meta once, into a typed WorkflowExtras.

import { parseDurationSeconds } from "../duration.js";
import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import { isPlace } from "../places/places.js";
import type { Place } from "../runs/home.js";
import { parseCron } from "../runs/cron.js";
import { fitSchema, isSchemaObject } from "../steps/answer.js";
import type { WorkflowMeta } from "../workflow-result.js";

export interface InputSpec {
  type?: "string" | "number" | "boolean" | "json";
  description?: string;
  required?: boolean;
  default?: unknown;
  choices?: unknown[];
  /** A json input's shape. A value that does not fit is a problem, as a wrong type is. */
  schema?: Record<string, unknown>;
}

/** An input a run must be given: one with no default that its spec does not mark required: false. */
export function isRequired(spec: InputSpec): boolean {
  return spec.required !== false && spec.default === undefined;
}

export interface WorkflowExtras {
  description?: string;
  inputs: Record<string, InputSpec>;
  outputs?: Record<string, unknown>;
  /** The shape of the workflow's result, from meta.schema. A result that does not fit fails. */
  schema?: Record<string, unknown>;
  place?: Place;
  concurrency?: number;
  /** "people" keeps agents from starting it. */
  startedBy: "anyone" | "people";
  /** The time limit on a run of it, as written, such as "2h". */
  timeout?: string;
  /** The cron the service starts it on, with the inputs of those runs. Without it, people and
   *  agents start it. */
  schedule?: { cron: string; inputs: Record<string, unknown> };
  /** What starts it from outside events, once the person turns each entry on with sous trigger on. */
  on?: OnEntry[];
  /** What is wrong in the meta itself. */
  metaProblems?: string[];
}

/** Who may cause a run: a trust word, or a list of trust words and names. */
export type From = "me" | "members" | "anyone" | string[];

/** One entry of meta.on. */
export interface OnEntry {
  /** The source by name: a file in .sous/sources, ~/.sous/sources or the ones sous ships. */
  source: string;
  /** The conditions. An item matches when all of them hold. */
  watch: Record<string, unknown>;
  /** The kinds that start a run. Default: the ones the source names. */
  events?: string[];
  /** Default "members". */
  from?: From;
  /** Values for the workflow's other inputs. */
  inputs: Record<string, unknown>;
  /** How often to poll, such as "1m". */
  every?: string;
  budget?: number;
  maxActive?: number;
  perDay?: number;
  burst?: number;
}

/** The input sous adds to a workflow with meta.on. A run gets the event in args.event. */
const EVENT_INPUT: InputSpec = { type: "json", required: true, description: "the outside event that started the run" };

export function workflowExtras(meta: WorkflowMeta): WorkflowExtras {
  const inputs: Record<string, InputSpec> = {};
  const rawInputs = meta.inputs;
  if (Array.isArray(rawInputs)) {
    for (const name of rawInputs) if (typeof name === "string") inputs[name] = { type: "string", required: true };
  } else if (rawInputs && typeof rawInputs === "object") {
    for (const [name, spec] of Object.entries(rawInputs as Record<string, unknown>)) {
      inputs[name] = typeof spec === "string" ? { type: "string", description: spec, required: true } : (spec as InputSpec);
    }
  }
  const extras: WorkflowExtras = {
    ...(typeof meta.description === "string" ? { description: meta.description } : {}),
    inputs,
    ...(meta.outputs && typeof meta.outputs === "object" ? { outputs: meta.outputs as Record<string, unknown> } : {}),
    ...(isPlace(meta.place) ? { place: meta.place } : {}),
    ...(typeof meta.concurrency === "number" && meta.concurrency > 0 ? { concurrency: Math.floor(meta.concurrency) } : {}),
    startedBy: meta.startedBy === "people" ? "people" : "anyone",
  };
  const problems: string[] = [];
  if (meta.schema !== undefined) {
    if (isSchemaObject(meta.schema)) extras.schema = meta.schema;
    else problems.push("meta.schema must be a JSON schema object");
  }
  for (const [name, spec] of Object.entries(inputs)) {
    if (!spec || typeof spec !== "object" || spec.schema === undefined) continue;
    if (!isSchemaObject(spec.schema)) problems.push(`meta.inputs.${name}.schema must be a JSON schema object`);
    else if (spec.type !== "json") problems.push(`meta.inputs.${name}.schema needs type: "json"`);
  }
  for (const key of LIMIT_KEYS) {
    if (meta[key] !== undefined && !isLimit(meta[key])) problems.push(`meta.${key} must be a whole number of at least 1, got ${JSON.stringify(meta[key])}`);
  }
  const timeout = timeoutOf(meta.timeout);
  if (timeout.timeout) extras.timeout = timeout.timeout;
  if (timeout.problem) problems.push(timeout.problem);
  const on = onOf(meta.on);
  problems.push(...on.problems);
  if (on.entries.length) {
    if (inputs.event) problems.push("meta.inputs.event: a workflow with meta.on gets the input event from sous. Give your input another name");
    extras.inputs = { ...inputs, event: EVENT_INPUT };
    extras.on = on.entries;
    on.entries.forEach((entry, index) => {
      const where = on.entries.length > 1 ? `meta.on[${index}].inputs` : "meta.on.inputs";
      if ("event" in entry.inputs) problems.push(`${where}: sous gives the input event, so leave it out`);
      for (const problem of checkInputs(extras, { ...entry.inputs, event: {} }).problems) problems.push(`${where}: ${problem.replace(/--/g, "")}`);
    });
  }
  const schedule = scheduleOf(meta.schedule);
  if (schedule.problem) problems.push(schedule.problem);
  if (schedule.schedule) {
    extras.schedule = schedule.schedule;
    for (const problem of checkInputs(extras, schedule.schedule.inputs).problems) problems.push(`meta.schedule.inputs: ${problem.replace(/--/g, "")}`);
  }
  if (problems.length) extras.metaProblems = problems;
  return extras;
}

/** The limits a meta may set. Each is off unless set. */
const LIMIT_KEYS = ["maxAgents", "maxNestingDepth"] as const;

function isLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** The limits of a run: the run's own and the meta's, each a whole number of at least 1. One the
 *  meta sets wrong is left out, and workflowExtras names it as a problem. */
export function metaLimits(meta: WorkflowMeta, own: { maxAgents?: number; maxNestingDepth?: number }): { maxAgents?: number; maxNestingDepth?: number } {
  const limits: { maxAgents?: number; maxNestingDepth?: number } = {};
  for (const key of LIMIT_KEYS) {
    // Every limit that is set holds, so the smaller one wins.
    const set = [own[key], isLimit(meta[key]) ? meta[key] : undefined].filter((value): value is number => value !== undefined);
    if (set.length) limits[key] = Math.min(...set);
  }
  return limits;
}

function scheduleOf(value: unknown): { schedule?: WorkflowExtras["schedule"]; problem?: string } {
  if (value === undefined) return {};
  const shape = 'meta.schedule must be a cron such as "0 9 * * 1-5", or { cron: "0 9 * * 1-5", inputs: { ... } }';
  const raw = typeof value === "string" ? { cron: value, inputs: {} } : value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  if (!raw || typeof raw.cron !== "string") return { problem: `${shape}, got ${JSON.stringify(value)}` };
  const inputs = raw.inputs ?? {};
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) return { problem: `meta.schedule.inputs must be an object of input values` };
  try {
    parseCron(raw.cron);
  } catch (error) {
    return { problem: `meta.schedule: ${(error as Error).message}` };
  }
  return { schedule: { cron: raw.cron.trim(), inputs: inputs as Record<string, unknown> } };
}

const ON_KEYS = new Set(["source", "watch", "events", "from", "inputs", "every", "budget", "maxActive", "perDay", "burst"]);

/** meta.on: one entry or a list. Each problem names the entry and the field. */
function onOf(value: unknown): { entries: OnEntry[]; problems: string[] } {
  if (value === undefined) return { entries: [], problems: [] };
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) return { entries: [], problems: ["meta.on must be an entry such as { source: \"github-pr\", watch: { repo: \"acme/api\" } }, or a list of them"] };
  const entries: OnEntry[] = [];
  const problems: string[] = [];
  list.forEach((raw, index) => {
    const where = Array.isArray(value) ? `meta.on[${index}]` : "meta.on";
    const before = problems.length;
    const entry = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
    if (!entry) return void problems.push(`${where} must be an object such as { source: "github-pr", watch: { repo: "acme/api" } }`);
    for (const key of Object.keys(entry)) if (!ON_KEYS.has(key)) problems.push(`${where}.${key} is not a setting of an on entry. It takes ${[...ON_KEYS].join(", ")}`);
    const object = (field: string) => entry[field] === undefined || (entry[field] !== null && typeof entry[field] === "object" && !Array.isArray(entry[field]));
    if (typeof entry.source !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(entry.source)) problems.push(`${where}.source must name a source, such as "github-pr"`);
    if (!object("watch")) problems.push(`${where}.watch must be an object of conditions`);
    if (!object("inputs")) problems.push(`${where}.inputs must be an object of input values`);
    if (entry.events !== undefined && (!Array.isArray(entry.events) || entry.events.length === 0 || !entry.events.every((kind) => typeof kind === "string"))) problems.push(`${where}.events must be a list of event kinds, such as ["matched"]`);
    const from = entry.from;
    if (from !== undefined && !["me", "members", "anyone"].includes(from as string) && !(Array.isArray(from) && from.length > 0 && from.every((who) => typeof who === "string" && who))) {
      problems.push(`${where}.from must be "me", "members", "anyone" or a list of trust words and names`);
    }
    if (entry.every !== undefined && parseDurationSeconds(entry.every) === undefined) problems.push(`${where}.every must be a time such as "1m" or "5m"`);
    for (const limit of ["budget", "maxActive", "perDay", "burst"] as const) {
      if (entry[limit] !== undefined && !(Number.isSafeInteger(entry[limit]) && (entry[limit] as number) > 0)) problems.push(`${where}.${limit} must be a whole number above 0`);
    }
    if (problems.length > before) return;
    entries.push({
      source: entry.source as string,
      watch: (entry.watch ?? {}) as Record<string, unknown>,
      inputs: (entry.inputs ?? {}) as Record<string, unknown>,
      ...(entry.events ? { events: entry.events as string[] } : {}),
      ...(from !== undefined ? { from: from as From } : {}),
      ...(entry.every !== undefined ? { every: String(entry.every) } : {}),
      ...Object.fromEntries((["budget", "maxActive", "perDay", "burst"] as const).filter((limit) => entry[limit] !== undefined).map((limit) => [limit, entry[limit]])),
    });
  });
  return { entries: problems.length ? [] : entries, problems };
}

function timeoutOf(value: unknown): { timeout?: string; problem?: string } {
  if (value === undefined) return {};
  if (parseDurationSeconds(value) === undefined) {
    return { problem: `meta.timeout must be a time such as "90s", "10m" or "2h", got ${JSON.stringify(value)}` };
  }
  return { timeout: typeof value === "number" ? `${value}s` : String(value).trim() };
}

function coerce(name: string, spec: InputSpec, value: unknown): unknown {
  const type = spec.type ?? "string";
  if (type === "string") return typeof value === "string" ? value : JSON.stringify(value);
  if (type === "number") {
    const number = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(number)) throw new Error(`--${name} must be a number, got "${String(value)}"`);
    return number;
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return value;
    const text = String(value).toLowerCase();
    if (["true", "yes", "1", ""].includes(text)) return true;
    if (["false", "no", "0"].includes(text)) return false;
    throw new Error(`--${name} must be true or false, got "${String(value)}"`);
  }
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`--${name} must be JSON, got "${value}"`);
  }
}

/**
 * Check the given values against the workflow's inputs. Fills defaults, converts types and
 * lists every problem at once. A workflow with no declared inputs takes any values.
 */
export function checkInputs(extras: WorkflowExtras, given: Record<string, unknown>): { args: Record<string, unknown>; problems: string[] } {
  const declared = Object.keys(extras.inputs);
  if (declared.length === 0) return { args: { ...given }, problems: [] };
  const args: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [name, value] of Object.entries(given)) {
    const spec = extras.inputs[name];
    if (!spec) {
      problems.push(`unknown input --${name}. This workflow takes: ${declared.map((d) => `--${d}`).join(", ")}`);
      continue;
    }
    try {
      args[name] = coerce(name, spec, value);
      if (spec.choices && !spec.choices.includes(args[name])) problems.push(`--${name} must be one of: ${spec.choices.join(", ")}`);
      if (spec.type === "json" && isSchemaObject(spec.schema)) {
        const fit = fitSchema(args[name], spec.schema);
        if (fit.ok) args[name] = fit.value;
        else problems.push(`--${name} does not fit its schema: ${fit.reason}`);
      }
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  for (const [name, spec] of Object.entries(extras.inputs)) {
    if (name in args) continue;
    if (spec.default !== undefined) args[name] = spec.default;
    else if (isRequired(spec)) problems.push(`missing input --${name}${spec.description ? ` (${spec.description})` : ""}`);
  }
  return { args, problems };
}

/**
 * The args a nested workflow() runs with: the same check and defaults as a run started from the
 * command line. Args that are no object pass as they are. Throws when an input is wrong or missing.
 */
export function nestedArgs(name: string, meta: WorkflowMeta, args: unknown): unknown {
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) return args;
  // A promise passes as it is, and the child awaits it.
  if (typeof (args as { then?: unknown } | undefined)?.then === "function") return args;
  const checked = checkInputs(workflowExtras(meta), (args ?? {}) as Record<string, unknown>);
  if (checked.problems.length) throw new Error(`workflow("${name}"): ${checked.problems.join("; ")}`);
  return checked.args;
}

/**
 * The result as it fits the workflow's meta.schema. With no schema, any result fits. A misfit
 * throws: for a workflow() call a plain error, which the parent may catch, and for a top-level run
 * a script error, which fails the run.
 */
export function fittedResult(meta: WorkflowMeta, result: unknown, child?: string): unknown {
  if (!isSchemaObject(meta.schema)) return result;
  const fit = fitSchema(result, meta.schema);
  if (fit.ok) return fit.value;
  if (child !== undefined) throw new Error(`workflow("${child}"): its result does not fit meta.schema: ${fit.reason}`);
  throw new WorkflowError(`the result does not fit meta.schema: ${fit.reason}`, WorkflowErrorCode.SCRIPT_ERROR, { recoverable: false });
}
