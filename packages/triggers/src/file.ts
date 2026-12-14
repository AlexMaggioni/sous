// The reader of a project's trigger file, .sous/triggers.yaml (triggers design 3.1 and 3.2). It
// checks every key in code and gives one plain sentence per problem, naming the trigger and the
// key. schema/triggers.schema.json states the same rules for editors. Pure: it takes the file's
// text.

import type { TriggerSource } from "@sous-run/sdk";
import { parse } from "yaml";
import { type Cron, parseCron } from "./cron.js";
import type { Condition } from "./filter.js";

/** Where a trigger sends its reports (design 3.2). */
export interface Report {
  /** `source`, `none`, or a connector as the connector key takes it. */
  to: string;
  settings?: Record<string, unknown>;
  secrets?: string[];
  queued?: boolean;
  link?: string;
}

/** A trigger of the file, as the reader gives it. A key left out stays out, except `inputs` and `remote`. */
export interface Trigger {
  name: string;
  /** From the one source key, or `unknown` when the trigger has none or more than one. */
  source: TriggerSource;
  /** The workflow's name or path. Missing only in a file with a problem. */
  workflow?: string;
  /** The cron line, as the file gives it, and read. */
  clock?: string;
  cron?: Cron;
  webhook?: { bearer?: string; token?: string; signature?: string; header?: string; prefix?: string };
  connector?: string;
  settings?: Record<string, unknown>;
  secrets?: string[];
  /** How often to poll, in milliseconds. */
  poll?: number;
  map?: Record<string, string>;
  when?: Record<string, Condition>;
  /** The inputs' templates. A number or a boolean of the file is its text. */
  inputs: Record<string, string>;
  /** The git remote to start from: `origin` when left out. */
  remote: string;
  /** The branch's template. */
  branch?: string;
  report?: Report;
  concurrency?: number;
}

/** What the reader gives: every trigger the file names, and every problem. A file with a problem runs no trigger. */
export interface TriggerFile {
  triggers: Trigger[];
  problems: string[];
}

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const SECRET = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CONNECTOR = /^(?:\.?\/.+|(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
const POLL = /^([1-9]\d*)([smh])$/;
const MAP_KEY = /^(?:id|item|kind|title|body|link|at|actor\.name|actor\.bot|labels|fields\..+)$/;
const WHEN_PATH = /^(?:id|source|kind|item|actor|title|body|link|at|labels|fields|raw)(?:\..+)?$/;
const UNIT = { s: 1000, m: 60_000, h: 3_600_000 } as const;

const SOURCES = ["clock", "webhook", "connector"] as const;
/** The keys of a trigger, in the order the reader checks them. */
const KEYS = [...SOURCES, "settings", "secrets", "poll", "map", "when", "workflow", "inputs", "remote", "branch", "report", "concurrency"];
/** The keys only one source takes. */
const ONLY: Record<string, "connector" | "webhook"> = { settings: "connector", secrets: "connector", poll: "connector", map: "webhook" };

const SECRET_WORDS = "letters, digits and underscores, not starting with a digit";
const CONDITION_WORDS =
  "A condition is text, a number, a boolean, a list of them, or a map of one key: contains, starts, matches, exists or not.";

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isScalar = (value: unknown): value is string | number | boolean => ["string", "number", "boolean"].includes(typeof value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isSecrets = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === "string" && SECRET.test(name));
const shown = (value: unknown) => JSON.stringify(value) ?? String(value);

/** Names in words: "a", "a and b", "a, b and c". */
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Reads the text of a trigger file. */
export function readTriggerFile(text: string): TriggerFile {
  let value: unknown;
  try {
    value = parse(text);
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0]!.trim();
    return { triggers: [], problems: [`.sous/triggers.yaml does not read as YAML: ${message}`] };
  }
  if (!isMap(value)) return { triggers: [], problems: [".sous/triggers.yaml must be a map with the key triggers."] };
  const extra = Object.keys(value).filter((key) => key !== "triggers");
  if (extra.length) return { triggers: [], problems: extra.map((key) => `.sous/triggers.yaml has the key ${shown(key)}, and its one key is triggers.`) };
  if (!("triggers" in value)) return { triggers: [], problems: [".sous/triggers.yaml must be a map with the key triggers."] };
  if (!isMap(value.triggers)) return { triggers: [], problems: ["triggers must map each trigger's name to its definition."] };
  const triggers: Trigger[] = [];
  const problems: string[] = [];
  for (const [name, definition] of Object.entries(value.triggers)) {
    const say = (sentence: string) => problems.push(`${name}: ${sentence}`);
    if (!NAME.test(name)) say("a trigger's name is lowercase letters, digits and dashes.");
    triggers.push(readTrigger(name, definition, say));
  }
  return { triggers, problems };
}

/** Reads one trigger's definition, and says each problem of it. */
function readTrigger(name: string, definition: unknown, say: (sentence: string) => void): Trigger {
  const trigger: Trigger = { name, source: "unknown", inputs: {}, remote: "origin" };
  if (!isMap(definition)) {
    say("the definition must be a map of keys.");
    return trigger;
  }
  for (const key of Object.keys(definition)) if (!KEYS.includes(key)) say(`the key ${shown(key)} is not a key of a trigger.`);
  const sources = SOURCES.filter((key) => key in definition);
  if (sources.length === 0) say("a trigger needs one source key: clock, webhook or connector.");
  if (sources.length > 1) say(`a trigger has one source key, and this one has ${listed([...sources])}.`);
  if (sources.length === 1) trigger.source = sources[0]!;
  for (const key of KEYS) {
    const value = definition[key];
    if (value === undefined) {
      if (key === "workflow") say("workflow is missing, and every trigger needs one.");
      continue;
    }
    const only = ONLY[key];
    if (only && trigger.source !== "unknown" && trigger.source !== only) {
      say(`${key} is only for a ${only} trigger.`);
      continue;
    }
    READERS[key]!(value, trigger, say);
  }
  const source = trigger.source;
  if (trigger.report?.to === "source" && (source === "clock" || source === "webhook")) {
    say(`report to source is only for a connector trigger, since a ${source} trigger has no service to tell. Give none or a connector.`);
  }
  return trigger;
}

/** Reads one key's value into the trigger, or says its problem. */
type KeyReader = (value: unknown, trigger: Trigger, say: (sentence: string) => void) => void;

const READERS: Record<string, KeyReader> = {
  clock(value, trigger, say) {
    if (typeof value !== "string") return say("clock must be a cron line of five fields, as text.");
    const read = parseCron(value);
    if ("problem" in read) return say(`clock ${shown(value)} does not read: ${read.problem}`);
    trigger.clock = value;
    trigger.cron = read.cron;
  },
  webhook(value, trigger, say) {
    const proofs = ["bearer", "token", "signature"];
    const one = "webhook takes one of bearer, token or signature, each the name of a secret.";
    if (!isMap(value)) return say(one);
    const extra = Object.keys(value).filter((key) => ![...proofs, "header", "prefix"].includes(key));
    if (extra.length) return extra.forEach((key) => say(`webhook has the key ${shown(key)}, and it takes bearer, token, signature, header and prefix.`));
    const given = proofs.filter((key) => key in value);
    if (given.length !== 1) return say(one);
    if (!("signature" in value) && ("header" in value || "prefix" in value)) return say("webhook takes header and prefix only with signature.");
    const proof = value[given[0]!];
    if (typeof proof !== "string" || !SECRET.test(proof)) return say(`webhook ${given[0]} is ${shown(proof)}, and a secret's name is ${SECRET_WORDS}.`);
    for (const key of ["header", "prefix"]) if (key in value && typeof value[key] !== "string") return say(`webhook ${key} must be text.`);
    trigger.webhook = value as Trigger["webhook"];
  },
  connector(value, trigger, say) {
    if (typeof value !== "string" || !CONNECTOR.test(value)) {
      return say(`connector is ${shown(value)}, and it must be an npm package with an exact version, such as name@1.2.3, or a path that starts with ./ or /.`);
    }
    trigger.connector = value;
  },
  settings(value, trigger, say) {
    if (!isMap(value)) return say("settings must be a map.");
    trigger.settings = value;
  },
  secrets(value, trigger, say) {
    if (!isSecrets(value)) return say(`secrets must be a list of secret names: ${SECRET_WORDS}.`);
    trigger.secrets = value;
  },
  poll(value, trigger, say) {
    const read = typeof value === "string" ? POLL.exec(value) : null;
    if (!read) return say(`poll is ${shown(value)}, and it must be a whole number with s, m or h, such as 30s, 5m or 1h.`);
    const ms = Number(read[1]) * UNIT[read[2] as keyof typeof UNIT];
    if (ms < 10_000) return say(`poll is ${value as string}, and it must be at least 10s.`);
    trigger.poll = ms;
  },
  map(value, trigger, say) {
    if (!isMap(value)) return say("map must map paths of the delivery to templates.");
    for (const [key, template] of Object.entries(value)) {
      if (!MAP_KEY.test(key)) say(`map has the key ${shown(key)}, and its keys are id, item, kind, title, body, link, at, actor.name, actor.bot, labels and fields.<name>.`);
      else if (typeof template !== "string") say(`map ${key} must be a template, as text.`);
    }
    trigger.map = value as Record<string, string>;
  },
  when(value, trigger, say) {
    if (!isMap(value)) return say("when must map a path of the delivery to a condition.");
    for (const [path, condition] of Object.entries(value)) {
      if (!WHEN_PATH.test(path)) {
        say(`when has the path ${shown(path)}, and a path starts with one of id, source, kind, item, actor, title, body, link, at, labels, fields or raw.`);
        continue;
      }
      const problem = conditionProblem(condition);
      if (problem) say(`when ${path} ${problem}`);
    }
    trigger.when = value as Record<string, Condition>;
  },
  workflow(value, trigger, say) {
    if (!isText(value)) return say("workflow must be the workflow's name or path, as text.");
    trigger.workflow = value;
  },
  inputs(value, trigger, say) {
    if (!isMap(value)) return say("inputs must map each input's name to a template.");
    for (const [name, template] of Object.entries(value)) {
      if (isScalar(template)) trigger.inputs[name] = String(template);
      else say(`input ${name} must be text, a number or a boolean.`);
    }
  },
  remote(value, trigger, say) {
    if (!isText(value)) return say("remote must be the name of a git remote, as text.");
    trigger.remote = value;
  },
  branch(value, trigger, say) {
    if (typeof value !== "string") return say("branch must be text.");
    trigger.branch = value;
  },
  report(value, trigger, say) {
    const report = readReport(value, (sentence) => say(`report ${sentence}`));
    if (report) trigger.report = report;
  },
  concurrency(value, trigger, say) {
    if (!Number.isInteger(value) || (value as number) < 1) return say(`concurrency is ${shown(value)}, and it must be a whole number of at least 1.`);
    trigger.concurrency = value as number;
  },
};

/** The problem of a condition of `when`, after its path, or undefined when it reads. */
function conditionProblem(condition: unknown): string | undefined {
  const unknown = `has a condition sous does not know. ${CONDITION_WORDS}`;
  if (isScalar(condition)) return undefined;
  if (Array.isArray(condition)) return condition.length && condition.every(isScalar) ? undefined : unknown;
  if (!isMap(condition) || Object.keys(condition).length !== 1) return unknown;
  const [key, value] = Object.entries(condition)[0]!;
  if (key === "contains") return isScalar(value) ? undefined : unknown;
  if (key === "starts") return typeof value === "string" ? undefined : unknown;
  if (key === "exists") return typeof value === "boolean" ? undefined : unknown;
  if (key === "not") return conditionProblem(value);
  if (key !== "matches" || typeof value !== "string") return unknown;
  try {
    new RegExp(value, "u");
    return undefined;
  } catch (error) {
    return `matches ${shown(value)}, which is not a regular expression: ${(error as Error).message}`;
  }
}

/** Reads the report key (design 3.2), saying each problem after "report ". */
function readReport(value: unknown, say: (sentence: string) => void): Report | undefined {
  if (value === "source" || value === "none") return { to: value };
  if (!isMap(value) || !("to" in value)) {
    say("must be source, none, or a map with to.");
    return undefined;
  }
  const problems: string[] = [];
  for (const key of Object.keys(value)) {
    if (!["to", "settings", "secrets", "queued", "link"].includes(key)) problems.push(`has the key ${shown(key)}, and it takes to, settings, secrets, queued and link.`);
  }
  const { to, settings, secrets, queued, link } = value;
  if (to !== "source" && to !== "none" && (typeof to !== "string" || !CONNECTOR.test(to))) {
    problems.push(`to is ${shown(to)}, and it must be source, none, or a connector as the connector key takes it.`);
  }
  if (settings !== undefined && !isMap(settings)) problems.push("settings must be a map.");
  if (secrets !== undefined && !isSecrets(secrets)) problems.push(`secrets must be a list of secret names: ${SECRET_WORDS}.`);
  if (queued !== undefined && typeof queued !== "boolean") problems.push("queued must be true or false.");
  if (link !== undefined && !isText(link)) problems.push("link must be the name of a result, as text.");
  problems.forEach(say);
  return problems.length ? undefined : (value as unknown as Report);
}
