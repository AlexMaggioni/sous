// The workflow file (design 3). readWorkflow reads its YAML into a WorkflowSource, with a problem
// for each key or value the schema refuses, named with the keys its place takes. It reads no other
// file: a { file } text, a script and a nested workflow stay as written, and resolve.ts reads them.
// bindInputs binds a run's inputs, and fill puts the values into a text. readInputs, bindInputs and
// readCopy are carried from sous 0.2.0's packages/cli/src/workflow.ts.

import { basename, extname, isAbsolute } from "node:path";
import { parse } from "yaml";
import { joined, parseError } from "./errors.js";
import { readDefaults, type Defaults } from "./home.js";
import type { Exit, Output, Script } from "./plan.js";

/** A text as the file writes it: the text itself, or a Markdown file beside the workflow file. */
export type Text = string | { file: string };

/** An input of the workflow. A default is kept as a text, as a run gives each value. */
export interface InputSpec {
  type?: "string" | "number" | "boolean";
  required: boolean;
  default?: string;
  description?: string;
}

/** The kind of a step, from the one kind key it has. */
export type Kind = "agent" | "approval" | "script" | "workflow" | "parallel";

/** A step or a branch as the file writes it, checked key by key. */
export interface StepSource {
  id: string;
  /** Undefined when the step has none or two of the kind keys. */
  kind?: Kind;
  /** "Step a", or "Branch x of step r", to start a sentence. */
  title: string;
  /** "step a", or "branch x of step r", inside a sentence. */
  label: string;
  /** The exits, with the defaults of design 3.3 applied. A branch has one, to done. */
  exits: Exit[];
  onFail?: string;
  inputs: string[];
  maxEntries?: number;
  /** An agent step's prompt, or an approval step's text. */
  text?: Text;
  script?: string;
  args: string[];
  run?: string;
  workflow?: string;
  with: Record<string, string>;
  /** A parallel step's branches. */
  branches: StepSource[];
  /** The step's own layer of settings (design 4.4). */
  settings: Defaults;
  fresh: boolean;
  session?: string;
  outputs: Output[];
  handoff: Script[];
}

/** A workflow file as it writes it, checked key by key. */
export interface WorkflowSource {
  name: string;
  description?: string;
  inputs: Record<string, InputSpec>;
  context?: Text;
  defaults: Defaults;
  place?: "worktree" | "folder";
  copy: string[];
  steps: StepSource[];
  /** The named results: a name, and the <step>/<file> whose latest saved text it gives (triggers design 8.5). */
  results: Record<string, string>;
}

const TOP_KEYS = ["name", "description", "inputs", "context", "defaults", "place", "copy", "steps", "results"];
const INPUT_KEYS = ["type", "required", "default", "description"];
const EXIT_KEYS = ["step", "when", "name"];
const SETTING_KEYS = ["agent", "harness", "model", "effort", "skills", "mcp_servers", "tools", "helpers", "secrets"];
const AGENT_KEYS = ["prompt", ...SETTING_KEYS, "fresh", "session", "outputs", "handoff"];
const COMMON = ["id", "to", "inputs", "max_entries"];
/** The keys a step of each kind takes, in the order of the schema. */
const STEP_KEYS: Record<Kind, string[]> = {
  agent: [...COMMON, ...AGENT_KEYS],
  approval: [...COMMON, "approval"],
  script: [...COMMON, "script", "args", "run", "on_fail", "outputs", "secrets"],
  workflow: [...COMMON, "workflow", "with"],
  parallel: [...COMMON, "parallel"],
};
/** The keys a branch of each kind takes: a step's, without to, on_fail and max_entries. */
const BRANCH_KEYS: Partial<Record<Kind, string[]>> = {
  agent: ["id", "inputs", ...AGENT_KEYS],
  script: ["id", "inputs", "script", "args", "run", "outputs", "secrets"],
  workflow: ["id", "inputs", "workflow", "with"],
};
const STEP_KINDS = ["prompt", "approval", "script", "run", "workflow", "parallel"];
const BRANCH_KINDS = ["prompt", "script", "run", "workflow"];
const KIND_OF: Record<string, Kind> = { prompt: "agent", approval: "approval", script: "script", run: "script", workflow: "workflow", parallel: "parallel" };
/** The flags of `sous run`, which an input's name cannot take. */
const FLAGS = ["from", "place", "set"];

/** A step id, an exit's name, a session's name and an input's name: letters, digits, dashes and underscores. */
const WORD = /^[A-Za-z0-9_-]+$/;
/** A reference to an artifact: <step>/<name>. */
const REFERENCE = /^[A-Za-z0-9_-]+\/.+$/;
/** A {{name}} in a text. */
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;
/**
 * A {{ inputs.name }}, the form other tools use, with any spaces or line breaks between the braces
 * and inputs.name. A $ just before the braces marks a GitHub Actions expression, which this does
 * not match.
 */
const INPUTS_FORM = /(?<!\$)\{\{\s*inputs\.([A-Za-z0-9_-]+)\s*\}\}/g;

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isScalar = (value: unknown): value is string | number | boolean => typeof value === "string" || typeof value === "number" || typeof value === "boolean";

function unknownKeys(where: string, value: Record<string, unknown>, known: string[], problems: string[]): void {
  for (const key of Object.keys(value)) if (!known.includes(key)) problems.push(`${where} has an unknown key \`${key}\`. It takes ${known.join(", ")}.`);
}

/** A text of one line or more. A number is taken as its text. */
function text(where: string, value: unknown, problems: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "number") return String(value);
  problems.push(`${where} must be a text.`);
  return undefined;
}

/** A text that is not empty, such as a command line or a script's path. */
function word(where: string, value: unknown, what: string, problems: string[]): string | undefined {
  if (typeof value === "string" && value.trim()) return value;
  problems.push(`${where} must be ${what}.`);
  return undefined;
}

/** A step id or done, as `to` or `on_fail` names it. A number is taken as its text. */
function target(value: unknown): string | undefined {
  const name = typeof value === "number" ? String(value) : value;
  return typeof name === "string" && WORD.test(name) ? name : undefined;
}

/**
 * A `copy` list: paths from the project's folder. A path outside the project, absolute or through
 * .., is a problem. `where` names the list, such as `copy` or `copy` in .sous/config.json.
 */
export function readCopy(where: string, value: unknown, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push(`${where} must be a list of paths, such as [.env].`);
    return [];
  }
  const paths: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) problems.push(`${where} lists something that is not a path.`);
    else if (isAbsolute(item) || item.split(/[\\/]/).includes("..")) problems.push(`${where} lists ${item}, which is outside the project. List paths from the project's folder, such as .env.`);
    else paths.push(item.trim());
  }
  return paths;
}

function readInputs(value: unknown, problems: string[]): Record<string, InputSpec> {
  const inputs: Record<string, InputSpec> = {};
  if (value === undefined || value === null) return inputs;
  if (!isMap(value)) {
    problems.push("`inputs` must be a map from an input's name to its options.");
    return inputs;
  }
  for (const [name, options] of Object.entries(value)) {
    if (!WORD.test(name)) problems.push(`The input ${name} needs a name of letters, digits, dashes and underscores.`);
    if (FLAGS.includes(name)) problems.push(`The input ${name} has the name of a sous run flag, so --${name} cannot give it. Rename it.`);
    const spec: InputSpec = { required: false };
    if (options !== null && options !== undefined) {
      if (!isMap(options)) {
        problems.push(`Input ${name} must be a map of options, such as { required: true }.`);
        continue;
      }
      unknownKeys(`Input ${name}`, options, INPUT_KEYS, problems);
      if (options.required !== undefined && typeof options.required !== "boolean") problems.push(`\`required\` of input ${name} must be true or false.`);
      spec.required = options.required === true;
      if (options.type !== undefined) {
        if (options.type === "string" || options.type === "number" || options.type === "boolean") spec.type = options.type;
        else problems.push(`\`type\` of input ${name} must be string, number or boolean.`);
      }
      if (options.default !== undefined && options.default !== null) {
        if (isScalar(options.default)) spec.default = String(options.default);
        else problems.push(`\`default\` of input ${name} must be a text, a number, or true or false.`);
      }
      const description = text(`\`description\` of input ${name}`, options.description, problems);
      if (description !== undefined) spec.description = description;
    }
    inputs[name] = spec;
  }
  return inputs;
}

/** A text that takes { file: <path> }: the text, or the file's path as written. */
function readText(where: string, value: unknown, problems: string[]): Text | undefined {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (isMap(value)) {
    unknownKeys(where, value, ["file"], problems);
    if (typeof value.file === "string" && value.file) return { file: value.file };
  }
  problems.push(`${where} must be a text, or { file: <path> }.`);
  return undefined;
}

/** The kind keys a step has, among those its place takes. */
const kindKeys = (data: Record<string, unknown>, kinds: string[]): string[] => kinds.filter((key) => key in data);

/** A list of scalars, each as its text: a script's args. */
function readArgs(where: string, value: unknown, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every(isScalar)) return value.map(String);
  problems.push(`${where} must be a list of texts, numbers, or true or false.`);
  return [];
}

function readOutputs(value: unknown, label: string, problems: string[]): Output[] {
  if (value === undefined || value === null) return [];
  if (!isMap(value)) {
    problems.push(`\`outputs\` of ${label} must be a map from a file's name to its description.`);
    return [];
  }
  const outputs: Output[] = [];
  for (const [file, spec] of Object.entries(value)) {
    if (/[\\/]/.test(file)) problems.push(`The output ${file} of ${label} must be a file's name, with no slash.`);
    const output: Output = { file };
    if (typeof spec === "string") output.description = spec;
    else if (isMap(spec)) {
      unknownKeys(`The output ${file} of ${label}`, spec, ["description", "schema"], problems);
      const description = text(`\`description\` of the output ${file} of ${label}`, spec.description, problems);
      if (description !== undefined) output.description = description;
      if (spec.schema !== undefined) output.schema = spec.schema as Record<string, unknown>;
    } else if (spec !== null) problems.push(`The output ${file} of ${label} must be a description, nothing, or { description, schema }.`);
    outputs.push(output);
  }
  return outputs;
}

function readHandoff(value: unknown, label: string, problems: string[]): Script[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push(`\`handoff\` of ${label} must be a list of scripts.`);
    return [];
  }
  const scripts: Script[] = [];
  for (const item of value) {
    if (typeof item === "string" && item) scripts.push({ script: item, args: [] });
    else if (isMap(item) && "run" in item) {
      unknownKeys(`A handoff command of ${label}`, item, ["run"], problems);
      const run = word(`\`run\` of a handoff of ${label}`, item.run, "a command line", problems);
      if (run !== undefined) scripts.push({ run });
    } else if (isMap(item) && "script" in item) {
      unknownKeys(`A handoff script of ${label}`, item, ["script", "args"], problems);
      const script = word(`\`script\` of a handoff of ${label}`, item.script, "the path of a script file", problems);
      if (script !== undefined) scripts.push({ script, args: readArgs(`\`args\` of a handoff of ${label}`, item.args, problems) });
    } else problems.push(`\`handoff\` of ${label} lists something that is not a script's path, { script, args } or { run }.`);
  }
  return scripts;
}

/** The exits `to` writes, before the defaults: a target, or a list of { step, when, name }. */
function readTo(value: unknown, label: string, problems: string[]): { step: string; name?: string; when?: string }[] | undefined {
  if (value === undefined || value === null) return undefined;
  const one = target(value);
  if (one !== undefined) return [{ step: one }];
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(`\`to\` of ${label} must be a step id or done, or a list of { step, when, name }.`);
    return undefined;
  }
  const exits: { step: string; name?: string; when?: string }[] = [];
  for (const item of value) {
    if (!isMap(item)) {
      problems.push(`An exit of ${label} must be a map such as { step: done }.`);
      continue;
    }
    unknownKeys(`An exit of ${label}`, item, EXIT_KEYS, problems);
    const step = target(item.step);
    if (step === undefined) {
      problems.push(`An exit of ${label} needs a \`step\`: a step id or done.`);
      continue;
    }
    const exit: { step: string; name?: string; when?: string } = { step };
    if (item.name !== undefined) {
      if (typeof item.name === "string" && WORD.test(item.name)) exit.name = item.name;
      else problems.push(`The exit name ${String(item.name)} of ${label} must be letters, digits, dashes and underscores.`);
    }
    const when = text(`\`when\` of an exit of ${label}`, item.when, problems);
    if (when !== undefined) exit.when = when;
    exits.push(exit);
  }
  return exits;
}

/** A step's id, or undefined with a problem. `position` is "Step number 2" or "Branch number 1 of step r". */
function readId(value: unknown, position: string, problems: string[]): string | undefined {
  const id = typeof value === "number" ? String(value) : value;
  if (typeof id !== "string" || !id) problems.push(`${position} has no id. Give it an id of letters, digits, dashes and underscores.`);
  else if (!WORD.test(id)) problems.push(`${position} has the id ${id}. An id is letters, digits, dashes and underscores.`);
  else if (id === "done") problems.push(`${position} has the id done, which ends the workflow. Give it another id.`);
  else return id;
  return undefined;
}

/** Where a step is: its place in the list, and the step whose branch it is, if it is one. */
interface Position {
  index: number;
  parent?: string;
}

/** A step or a branch of the file `file`, read key by key, with its exits left for readSteps. */
function readStep(value: unknown, at: Position, file: string, problems: string[]): (StepSource & { to?: ReturnType<typeof readTo> }) | undefined {
  const position = at.parent === undefined ? `Step number ${at.index + 1}` : `Branch number ${at.index + 1} of step ${at.parent}`;
  if (!isMap(value)) {
    problems.push(`${position} must be a map of keys, such as { id: a, prompt: Do a. }.`);
    return undefined;
  }
  const id = readId(value.id, position, problems);
  if (id === undefined) return undefined;
  const branch = at.parent !== undefined;
  const title = branch ? `Branch ${id} of step ${at.parent}` : `Step ${id}`;
  const label = branch ? `branch ${id} of step ${at.parent}` : `step ${id}`;
  const kinds = kindKeys(value, branch ? BRANCH_KINDS : STEP_KINDS);
  const names = branch ? joined(BRANCH_KINDS) : joined(STEP_KINDS);
  if (kinds.length === 0) problems.push(`${title} has none of ${names}. One of them says what the ${branch ? "branch" : "step"} does.`);
  if (kinds.length > 1) {
    const one = branch ? "prompt, script or run, and workflow" : "prompt, approval, script or run, workflow and parallel";
    problems.push(`${title} has ${joined(kinds)}. A ${branch ? "branch" : "step"} has exactly one of ${one}.`);
  }
  const kind = kinds.length === 1 ? KIND_OF[kinds[0]!] : undefined;
  if (kind !== undefined) unknownKeys(title, value, (branch ? BRANCH_KEYS[kind] : STEP_KEYS[kind])!, problems);
  const step: StepSource & { to?: ReturnType<typeof readTo> } = { id, title, label, exits: [], inputs: [], args: [], with: {}, branches: [], settings: {}, fresh: false, outputs: [], handoff: [] };
  if (kind !== undefined) step.kind = kind;
  if (!branch) {
    const to = readTo(value.to, label, problems);
    if (to !== undefined) step.to = to;
    if (value.on_fail !== undefined) {
      const onFail = target(value.on_fail);
      if (onFail === undefined) problems.push(`\`on_fail\` of ${label} must be a step id or done.`);
      else step.onFail = onFail;
    }
    if (value.max_entries !== undefined) {
      if (Number.isInteger(value.max_entries) && (value.max_entries as number) >= 1) step.maxEntries = value.max_entries as number;
      else problems.push(`\`max_entries\` of ${label} must be a whole number of 1 or more.`);
    }
  }
  if (value.inputs !== undefined && value.inputs !== null) {
    if (!Array.isArray(value.inputs)) problems.push(`\`inputs\` of ${label} must be a list of references such as plan/plan.md.`);
    else
      for (const item of value.inputs) {
        if (typeof item === "string" && REFERENCE.test(item)) step.inputs.push(item);
        else problems.push(`\`inputs\` of ${label} lists ${String(item)}, which is not a reference such as plan/plan.md.`);
      }
  }
  readKindKeys(value, step, branch ? `steps.${at.parent}.parallel.${id}` : `steps.${id}`, file, problems);
  return step;
}

/** The keys of each kind, which the step's unknown keys allow or name. */
function readKindKeys(value: Record<string, unknown>, step: StepSource, key: string, file: string, problems: string[]): void {
  const { label } = step;
  if ("prompt" in value) step.text = readText(`\`prompt\` of ${label}`, value.prompt, problems);
  if ("approval" in value) step.text = readText(`\`approval\` of ${label}`, value.approval, problems);
  const settings = Object.fromEntries(SETTING_KEYS.filter((name) => value[name] !== undefined).map((name) => [name, value[name]]));
  if (Object.keys(settings).length) {
    try {
      step.settings = readDefaults(settings, key, file);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  if (value.fresh !== undefined) {
    if (typeof value.fresh === "boolean") step.fresh = value.fresh;
    else problems.push(`\`fresh\` of ${label} must be true or false.`);
  }
  if (value.session !== undefined) {
    if (typeof value.session === "string" && WORD.test(value.session)) step.session = value.session;
    else problems.push(`\`session\` of ${label} must be a name of letters, digits, dashes and underscores.`);
  }
  step.outputs = readOutputs(value.outputs, label, problems);
  step.handoff = readHandoff(value.handoff, label, problems);
  if ("script" in value) step.script = word(`\`script\` of ${label}`, value.script, "the path of a script file", problems);
  if ("run" in value) step.run = word(`\`run\` of ${label}`, value.run, "a command line", problems);
  // A command line takes its arguments in itself, so `args` goes only with `script`. Two kind keys already have their problem.
  if ("run" in value && !("script" in value) && value.args !== undefined) problems.push(`\`args\` of ${label} goes with \`script\`, and the ${label.startsWith("branch ") ? "branch" : "step"} has \`run\`. Write the arguments in its command line.`);
  else step.args = readArgs(`\`args\` of ${label}`, value.args, problems);
  if ("workflow" in value) step.workflow = word(`\`workflow\` of ${label}`, value.workflow, "a workflow's name, or a path that ends in .yaml or .yml", problems);
  if (value.with !== undefined && value.with !== null) {
    if (!isMap(value.with)) problems.push(`\`with\` of ${label} must be a map from an input's name to its value.`);
    else
      for (const [name, given] of Object.entries(value.with)) {
        if (isScalar(given)) step.with[name] = String(given);
        else problems.push(`\`with\` of ${label} gives ${name} a value that is not a text, a number, or true or false.`);
      }
  }
  if ("parallel" in value) {
    if (!Array.isArray(value.parallel) || value.parallel.length === 0) problems.push(`\`parallel\` of ${label} must be a list of branches, at least one.`);
    else
      value.parallel.forEach((item, index) => {
        const branch = readStep(item, { index, parent: step.id }, file, problems);
        if (branch === undefined) return;
        branch.exits = [{ name: "done", to: "done" }];
        step.branches.push(branch);
      });
  }
}

/** The top-level `results`: a map from a plain name to a reference. resolve.ts checks that each names a file a step saves. */
function readResults(value: unknown, problems: string[]): Record<string, string> {
  const results: Record<string, string> = {};
  if (value === undefined || value === null) return results;
  if (!isMap(value)) {
    problems.push("`results` must be a map from a name to a reference such as open-pr/pr-url.txt.");
    return results;
  }
  for (const [name, ref] of Object.entries(value)) {
    if (!WORD.test(name)) problems.push(`The result ${name} needs a name of letters, digits, dashes and underscores.`);
    else if (typeof ref !== "string" || !REFERENCE.test(ref)) problems.push(`\`results\` gives ${name} the value ${String(ref)}, which is not a reference such as open-pr/pr-url.txt.`);
    else results[name] = ref;
  }
  return results;
}

/** The exits of a step: `to` with its names, else the next step, and `approve` for an approval's one exit. */
function exitsOf(step: StepSource & { to?: ReturnType<typeof readTo> }, next: string, problems: string[]): Exit[] {
  const written = step.to ?? [{ step: next }];
  if (written.length > 1 && (step.kind === "script" || step.kind === "workflow" || step.kind === "parallel")) {
    const failure = step.kind === "script" ? " A script's failure takes on_fail." : "";
    problems.push(`${step.title} is a ${step.kind} step, which has one way out, so its \`to\` names one step.${failure}`);
  }
  const approve = step.kind === "approval" && written.length === 1;
  return written.map((exit) => ({ name: exit.name ?? (approve ? "approve" : exit.step), to: exit.step, ...(exit.when !== undefined ? { when: exit.when } : {}) }));
}

/**
 * Reads a workflow file's YAML, `source`, from the file `file`. The workflow is undefined when the
 * file is no YAML map with a list of steps. Otherwise it holds every step that has an id, and the
 * problems name each key or value the schema refuses.
 */
export function readWorkflow(source: string, file: string): { workflow?: WorkflowSource; problems: string[] } {
  const problems: string[] = [];
  let data: unknown;
  try {
    data = parse(source);
  } catch (error) {
    return { problems: [`${file} does not parse: ${parseError(error)}`] };
  }
  if (!isMap(data)) return { problems: [`${file} must hold a map of keys, such as steps.`] };
  unknownKeys("The workflow", data, TOP_KEYS, problems);
  const workflow: WorkflowSource = {
    name: basename(file, extname(file)),
    inputs: readInputs(data.inputs, problems),
    defaults: {},
    copy: readCopy("`copy`", data.copy, problems),
    steps: [],
    results: readResults(data.results, problems),
  };
  if (data.name !== undefined) {
    if (typeof data.name === "string" && WORD.test(data.name)) workflow.name = data.name;
    else problems.push("`name` must be letters, digits, dashes and underscores.");
  }
  const description = text("`description`", data.description, problems);
  if (description !== undefined) workflow.description = description;
  if (data.context !== undefined && data.context !== null) workflow.context = readText("`context`", data.context, problems);
  if (data.defaults !== undefined && data.defaults !== null) {
    try {
      workflow.defaults = readDefaults(data.defaults, "defaults", file);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  if (data.place !== undefined) {
    if (data.place === "worktree" || data.place === "folder") workflow.place = data.place;
    else problems.push("`place` must be worktree or folder.");
  }
  if (!Array.isArray(data.steps) || data.steps.length === 0) return { problems: [...problems, "`steps` must be a list of steps, at least one."] };
  const steps = data.steps.flatMap((item, index) => readStep(item, { index }, file, problems) ?? []);
  steps.forEach((step, index) => {
    step.exits = exitsOf(step, steps[index + 1]?.id ?? "done", problems);
    delete step.to;
  });
  workflow.steps = steps;
  return { workflow, problems };
}

/** The names of the {{name}} placeholders of a text, each once, in the order they come. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!))];
}

/** The names of the {{ inputs.name }} of a text, each once, in the order they come (decision 113). */
export function inputsForms(text: string): string[] {
  return [...new Set([...text.matchAll(INPUTS_FORM)].map((match) => match[1]!))];
}

/** The text with each {{name}} of a declared input replaced by its value, or by nothing when it has none. Other names stay as written. */
export function fill(text: string, values: Record<string, string>, declared: readonly string[]): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (declared.includes(name) ? (Object.hasOwn(values, name) ? values[name]! : "") : whole));
}

/** Why a value does not fit an input's type, or undefined when it does. */
function typeProblem(spec: InputSpec, value: string): string | undefined {
  if (spec.type === "number" && (value.trim() === "" || !Number.isFinite(Number(value)))) return "a number";
  if (spec.type === "boolean" && value !== "true" && value !== "false") return "true or false";
  return undefined;
}

/** The values of a workflow's inputs: each given one over its default. What is unknown, missing or of the wrong type is listed for the caller's sentences. */
export function inputValues(
  inputs: Record<string, InputSpec>,
  given: Record<string, string>,
): { values: Record<string, string>; unknown: string[]; missing: string[]; wrong: { name: string; value: string; type: string }[] } {
  const values: Record<string, string> = {};
  const unknown = Object.keys(given).filter((name) => !Object.hasOwn(inputs, name));
  const missing: string[] = [];
  const wrong: { name: string; value: string; type: string }[] = [];
  for (const [name, spec] of Object.entries(inputs)) {
    const value = (Object.hasOwn(given, name) ? given[name] : undefined) ?? spec.default;
    if (value === undefined) {
      if (spec.required) missing.push(name);
      continue;
    }
    values[name] = value;
    const type = typeProblem(spec, value);
    if (type !== undefined) wrong.push({ name, value, type });
  }
  return { values, unknown, missing, wrong };
}

/**
 * A run's inputs: the given ones over the defaults, and a problem for each unknown one, each
 * required one with no value, and each value of the wrong type. With no `given`, as `sous check`
 * reads a workflow, a required input with no value is no problem.
 */
export function bindInputs(workflow: Pick<WorkflowSource, "name" | "inputs">, given: Record<string, string> | undefined): { values: Record<string, string>; problems: string[] } {
  const { values, unknown, missing, wrong } = inputValues(workflow.inputs, given ?? {});
  const problems = unknown.map((name) => `${workflow.name} has no input ${name}. Its inputs: ${Object.keys(workflow.inputs).join(", ") || "none"}.`);
  if (given !== undefined) for (const name of missing) problems.push(`The input ${name} is required. Give it as --${name} <value>.`);
  for (const { name, value, type } of wrong) problems.push(`The input ${name} must be ${type}, and it got ${value}.`);
  return { values, problems };
}
