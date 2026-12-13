// The settings of an agent step (design 4.4): its layers, highest first, and the --set of a run
// above them all. layered takes the first value of model, effort, harness and helpers, and adds up
// skills, MCP servers, tools and secrets. readSets reads each --set against the run's agent steps, and
// checkSets checks the accepted ones against what the programs offer, in the words of the old
// --set with steps in place of members. offerReader asks the programs what they offer. It decides
// from what it is given and reads no file. Carried in part from sous 0.2.0's packages/cli/src/settings.ts.

import type { Harness, McpServer } from "@sous-run/harnesses";
import { joined } from "./errors.js";
import type { Defaults, HelpersMode } from "./home.js";

/** The programs a session runs on. */
export type Program = "claude" | "codex";

const PROGRAMS: Program[] = ["claude", "codex"];

/** The name of each program in a text. */
export const PROGRAM_NAMES: Record<Program, string> = { claude: "Claude Code", codex: "Codex" };

/** The effort levels each program takes, as the harnesses check them. */
export const EFFORTS: Record<Program, string[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh"],
};

/** What a program offers: the problem that keeps it from running, or its models when sous could read them. */
export type Offers = Partial<Record<Program, { problem?: string; models?: string[] }>>;

/** What settings need from each program: `ready` asks whether it can run, and `models` asks that and its list of models. */
export type Asked = Partial<Record<Program, "ready" | "models">>;

/** A layer of settings and the words that name it after "from", such as "the step". */
export interface Layer {
  from: string;
  values: Defaults;
}

/** A value and the layer it came from. */
export interface Sourced {
  value: string;
  from: string;
}

/** What a step's layers give, before --set. */
export interface Layered {
  harness: Program;
  model?: Sourced;
  effort?: Sourced;
  skills?: string[];
  mcpServers?: McpServer[];
  tools?: { allow?: string[]; deny?: string[] };
  helpers: { mode: HelpersMode; max: number; depth: number };
  /** The named secrets, each with the highest layer that lists it. */
  secrets?: Sourced[];
}

const HELPERS = { mode: "on" as HelpersMode, max: 8, depth: 2 };

/** The names of the lists, each name once, in the order of the layers. */
const addUp = (lists: (string[] | undefined)[]): string[] => [...new Set(lists.flatMap((list) => list ?? []))];

/** The secrets the layers list, highest first, each name once with the highest layer that lists it (triggers design 8.4). */
export function secretsOf(layers: Layer[]): Sourced[] {
  const secrets = new Map<string, string>();
  for (const layer of layers) for (const name of layer.values.secrets ?? []) if (!secrets.has(name)) secrets.set(name, layer.from);
  return [...secrets].map(([value, from]) => ({ value, from }));
}

/**
 * What the layers give, highest first. The agent file's harness, when it names one, beats every
 * layer, so the file's layer carries none. Else the first layer that sets one wins, and claude when
 * none does. Model, effort and helpers take the first value set. Skills and the two tools lists add
 * up. An MCP server takes the highest layer that names it, and false there drops it.
 */
export function layered(layers: Layer[], fileHarness?: Program): Layered {
  const first = <K extends keyof Defaults>(key: K): { value: NonNullable<Defaults[K]>; from: string } | undefined => {
    const layer = layers.find((one) => one.values[key] !== undefined);
    return layer === undefined ? undefined : { value: layer.values[key]!, from: layer.from };
  };
  const result: Layered = { harness: fileHarness ?? first("harness")?.value ?? "claude", helpers: { ...HELPERS } };
  const model = first("model");
  if (model !== undefined) result.model = model;
  const effort = first("effort");
  if (effort !== undefined) result.effort = effort;
  const helpers = first("helpers")?.value;
  if (typeof helpers === "string") result.helpers.mode = helpers;
  else if (helpers !== undefined) result.helpers = { mode: helpers.mode ?? HELPERS.mode, max: helpers.max ?? HELPERS.max, depth: helpers.depth ?? HELPERS.depth };
  const skills = addUp(layers.map((layer) => layer.values.skills));
  if (skills.length) result.skills = skills;
  const servers = new Map<string, McpServer | false>();
  for (const layer of layers) {
    for (const [name, server] of Object.entries(layer.values.mcp_servers ?? {})) {
      if (servers.has(name)) continue;
      if (server === false) servers.set(name, false);
      else if ("command" in server) servers.set(name, { name, type: "stdio", command: server.command, ...(server.args ? { args: server.args } : {}), ...(server.env ? { env: server.env } : {}) });
      else servers.set(name, { name, type: "http", url: server.url, ...(server.headers ? { headers: server.headers } : {}) });
    }
  }
  const mcpServers = [...servers.values()].filter((server): server is McpServer => server !== false);
  if (mcpServers.length) result.mcpServers = mcpServers;
  const allow = addUp(layers.map((layer) => layer.values.tools?.allow));
  const deny = addUp(layers.map((layer) => layer.values.tools?.deny));
  if (allow.length || deny.length) result.tools = { ...(allow.length ? { allow } : {}), ...(deny.length ? { deny } : {}) };
  const secrets = secretsOf(layers);
  if (secrets.length) result.secrets = secrets;
  return result;
}

/** The sentence that refuses a model the program does not list, or undefined when it passes. With no list, or an empty one, any model passes, and on Claude Code a model that starts with claude- does. */
export function modelProblem(program: Program, model: string, offers: Offers): string | undefined {
  const models = offers[program]?.models;
  if (!models?.length || models.includes(model) || (program === "claude" && model.startsWith("claude-"))) return undefined;
  return `${PROGRAM_NAMES[program]} has no model ${model}`;
}

/** The sentence that refuses an effort the program does not take, or undefined when it passes. */
export function effortProblem(program: Program, effort: string): string | undefined {
  return EFFORTS[program].includes(effort) ? undefined : `${PROGRAM_NAMES[program]} has no effort ${effort}`;
}

/** The list a model refusal ends with: "It lists: a, b." */
export const modelList = (program: Program, offers: Offers): string => `It lists: ${(offers[program]?.models ?? []).join(", ")}.`;

/** The list an effort refusal ends with: "It takes a, b." */
export const effortList = (program: Program): string => `It takes ${EFFORTS[program].join(", ")}.`;

/**
 * The warnings of design 3.6 for a session on Codex: skills, which Codex takes no list of, and
 * built-in tools in `tools`, which Codex has no switch for. A tool whose name starts with mcp__ is a
 * server's. `subject` starts the sentence, such as "Step a" or "The agent file <file>".
 */
export function codexWarnings(subject: string, skills: string[] | undefined, tools: { allow?: string[]; deny?: string[] } | undefined): string[] {
  const warnings: string[] = [];
  if (skills?.length) warnings.push(`${subject} runs on Codex with skills, and Codex takes no list of skills for a session, so they do not reach it.`);
  const builtIn = addUp([tools?.allow, tools?.deny]).filter((tool) => !tool.startsWith("mcp__"));
  if (builtIn.length) warnings.push(`${subject} runs on Codex and lists built-in tools in \`tools\`: ${joined(builtIn)}. Codex has no switch for them.`);
  return warnings;
}

const KEYS = ["model", "effort", "harness"] as const;

/** [<step>.]<key>=<value>: the step and the key hold no dot or equals sign, the value may. */
const GRAMMAR = /^(?:([^.=]+)\.)?([^.=]+)=(.+)$/;

/** An agent session a --set may reach: an agent step of the run's own workflow, or an agent branch of one of its parallel steps. */
export interface SetTarget {
  /** The step a --set names to reach it: the agent step's id, or the parallel step's. */
  step: string;
  /** The session's program after its layers. A harness set changes it. */
  harness: Program;
  /** The agent file, when it names a harness. */
  fileWithHarness?: { file: string; harness: Program };
  /** The model and effort a set gives it. */
  model?: string;
  effort?: string;
}

/** A --set that readSets took: its text, the targets it reaches, its key and its value. */
export interface ReadSet {
  text: string;
  targets: SetTarget[];
  key: (typeof KEYS)[number];
  value: string;
}

/**
 * Reads each --set against the targets. The form with no step reaches every target. A set is
 * refused with a sentence when it does not match the grammar, names no step a --set can name (an
 * agent step of the run's own workflow, or a parallel step with an agent branch), names no
 * setting, names no harness, or moves a session whose agent file names another harness. A harness set
 * then moves its targets, so a model or an effort is checked against the program after it.
 */
export function readSets(sets: string[], targets: SetTarget[]): { read: ReadSet[]; problems: string[] } {
  const steps = [...new Set(targets.map((target) => target.step))];
  const read: ReadSet[] = [];
  const problems: string[] = [];
  for (const text of sets) {
    const refuse = (why: string) => problems.push(`--set ${text}: ${why}`);
    const match = GRAMMAR.exec(text);
    // build=opus names a step and no key. A step named model takes model=opus as its model.
    if (!match || (match[1] === undefined && steps.includes(match[2]!) && !(KEYS as readonly string[]).includes(match[2]!))) {
      refuse("write it as [<step>.]<key>=<value>, where the key is model, effort or harness.");
      continue;
    }
    const [, step, key, value] = match as unknown as [string, string | undefined, string, string];
    if (step !== undefined && !steps.includes(step)) {
      refuse(`the run has no step ${step} that a --set can name. The steps a --set can name: ${joined(steps) || "none"}.`);
      continue;
    }
    if (!(KEYS as readonly string[]).includes(key)) {
      refuse(`${key} is not a setting. Set model, effort or harness.`);
      continue;
    }
    const reached = targets.filter((target) => step === undefined || target.step === step);
    if (key === "harness") {
      if (!(PROGRAMS as string[]).includes(value)) {
        refuse(`there is no harness ${value}. The harnesses are claude and codex.`);
        continue;
      }
      const fixed = reached.find((target) => target.fileWithHarness !== undefined && target.fileWithHarness.harness !== value);
      if (fixed !== undefined) {
        const { file, harness } = fixed.fileWithHarness!;
        refuse(`the step ${fixed.step} runs the agent file ${file}, which names ${PROGRAM_NAMES[harness]}. Only a step whose agent file names no harness takes a harness.`);
        continue;
      }
    }
    read.push({ text, targets: reached, key: key as ReadSet["key"], value });
  }
  for (const set of read) if (set.key === "harness") for (const target of set.targets) target.harness = set.value as Program;
  return { read, problems };
}

/** What the sets ask of the programs: whether each is ready once a harness is set, and the models of each program a model is set on. */
export function setsAsk(read: ReadSet[], asked: Asked): void {
  for (const set of read) {
    if (set.key === "harness") for (const program of PROGRAMS) asked[program] ??= "ready";
    if (set.key === "model") for (const target of set.targets) asked[target.harness] = "models";
  }
}

/**
 * Checks the sets readSets took against what the programs offer, and gives each target the model
 * and effort of the sets that pass. A harness needs its program ready, an effort the levels of each
 * target's program, and a model the list of each target's program.
 */
export function checkSets(read: ReadSet[], offers: Offers): string[] {
  const problems: string[] = [];
  for (const set of read) {
    const refuse = (why: string) => problems.push(`--set ${set.text}: ${why}`);
    if (set.key === "harness") {
      const problem = offers[set.value as Program]?.problem;
      if (problem !== undefined) {
        const ready = PROGRAMS.filter((program) => offers[program]?.problem === undefined);
        refuse(`${PROGRAM_NAMES[set.value as Program]} is not ready on this machine: ${problem} Ready: ${ready.join(", ") || "none"}.`);
      }
      continue;
    }
    const program = set.targets.map((target) => target.harness).find((one) => (set.key === "effort" ? effortProblem(one, set.value) : modelProblem(one, set.value, offers)) !== undefined);
    if (program !== undefined) {
      if (set.key === "effort") refuse(`${effortProblem(program, set.value)}. ${effortList(program)}`);
      else refuse(`${modelProblem(program, set.value, offers)}. ${modelList(program, offers)}`);
      continue;
    }
    for (const target of set.targets) target[set.key] = set.value;
  }
  return problems;
}

/** How long, in ms, a program's list of models is kept before the next call asks it again (decision 100). */
const MODELS_KEPT_MS = 5 * 60_000;

/** How long, in ms, a program's answer on its login is kept, so a person who just logged in sees it soon (decision 100). */
const LOGIN_KEPT_MS = 60_000;

/** What a program said when asked whether someone is logged in to it. */
export type Login = "yes" | "no" | "unknown";

/**
 * Answers of the programs, kept by program and file: the answer of `program` at `path`, which `ask`
 * gives. An answer is kept `keptMs` from when it was asked, and calls that come while it is asked
 * share it, so a program starts at most once in that time (decision 100). A call `afresh` asks
 * anyway, and its answer replaces the kept one. A failed ask, or an answer `kept` refuses, is
 * forgotten, so the next call asks again.
 */
function keeper<T>(keptMs: number, now: () => number, kept: (answer: T) => boolean = () => true): (program: Program, path: string, ask: () => Promise<T>, afresh?: boolean) => Promise<T> {
  const answers = new Map<string, { at: number; answer: Promise<T> }>();
  return (program, path, ask, afresh = false) => {
    const key = `${program}\n${path}`;
    const known = answers.get(key);
    if (!afresh && known && now() - known.at < keptMs) return known.answer;
    const asked = { at: now(), answer: ask() };
    answers.set(key, asked);
    const forget = () => {
      if (answers.get(key) === asked) answers.delete(key);
    };
    asked.answer.then((answer) => (kept(answer) ? undefined : forget()), forget);
    return asked.answer;
  };
}

/** The lists of models of the programs, each kept five minutes. An empty list counts as a failed ask, so it is not kept. */
export const modelLists = (now: () => number = Date.now) => keeper<string[]>(MODELS_KEPT_MS, now, (list) => list.length > 0);

/**
 * The programs' answers on their logins, each kept one minute. "unknown" comes from a check that
 * failed, timed out or said something sous cannot read, so it is not kept.
 */
export const loginChecks = (now: () => number = Date.now) => keeper<Login>(LOGIN_KEPT_MS, now, (said) => said !== "unknown");

/** The lists of models a reader shares with the others, as modelLists gives them. */
export type ModelLists = ReturnType<typeof modelLists>;

/**
 * Reads what each asked program offers, all at once: the problem finding it or its version gives,
 * and its list of models when asked for it, from `lists`, which the readers share. A list that did
 * not come in the harness's time limit is an empty offer, read again the next time.
 */
export function offerReader(harnessOf: (program: Program) => Harness, lists: ModelLists): (asked: Asked) => Promise<Offers> {
  const offerOf = async (program: Program, need: "ready" | "models"): Promise<{ problem?: string; models?: string[] }> => {
    const harness = harnessOf(program);
    const found = harness.find();
    if ("problem" in found) return { problem: found.problem };
    const { problem } = await harness.version(found.path);
    if (problem !== undefined) return { problem };
    if (need === "ready") return {};
    try {
      return { models: await lists(program, found.path, () => harness.models()) };
    } catch {
      return {};
    }
  };
  return async (asked) => {
    const programs = PROGRAMS.filter((program) => asked[program] !== undefined);
    const offers = await Promise.all(programs.map((program) => offerOf(program, asked[program]!)));
    return Object.fromEntries(programs.map((program, index) => [program, offers[index]!]));
  };
}
