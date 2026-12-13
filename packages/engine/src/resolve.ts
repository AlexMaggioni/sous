// resolvePlan (design 6.1 step 1): it reads a workflow, its nested workflows, its prompt files and
// its agent files, checks them (design 3.6), binds the inputs and resolves each agent step's
// settings through the layers of 4.4 and --set, into the plan of 17.1. The overseer's agent goes
// through the same layers below the step's own, and no --set reaches it. check gives the problems and
// the warnings of a workflow, or of an agent file alone, as `sous check` and POST /check answer.
// Ticket 3's run start and ticket 6's POST /check call these two.
//
// Each workflow file is a frame: the run's own, each nested one, and each branch of a parallel
// step. A problem found in a nested workflow's file starts with that file's path from the project.

import { basename, dirname, extname, resolve, sep } from "node:path";
import { findAgent, readAgentFile, type AgentFile } from "./agents.js";
import { pickAvatar } from "./avatar.js";
import { graphProblems, type Node, type Reference } from "./checks.js";
import { joined } from "./errors.js";
import { secretNames } from "./env.js";
import { readConfig, type Defaults, type HomePaths } from "./home.js";
import { schemaProblems } from "./json-schema.js";
import type { Avatar } from "@sous-run/sdk";
import type { AgentStep, ParallelStep, Plan, PlanStep, Script, ScriptStep, SessionSettings, StepBase, WorkflowStep } from "./plan.js";
import { findWorkflow, gitWarnings, isFile, isPath, noWorkflow, OLD, outside, readProjectConfig, readSource, shown, workflowNames, type ProjectConfig } from "./project.js";
import {
  checkSets,
  codexWarnings,
  effortList,
  effortProblem,
  layered,
  modelList,
  modelProblem,
  PROGRAM_NAMES,
  readSets,
  secretsOf,
  setsAsk,
  type Asked,
  type Layered,
  type Offers,
  type Program,
  type SetTarget,
  type Sourced,
} from "./settings.js";
import { bindInputs, fill, inputsForms, inputValues, placeholders, readWorkflow, type StepSource, type Text, type WorkflowSource } from "./workflow.js";

/** What a plan is asked for: a workflow, or a prompt with an optional agent. */
export interface PlanRequest {
  /** The workflow's name, or its path from the project folder. Left out, the run is of `prompt`. */
  workflow?: string;
  /** The prompt of a run of one agent step, as `sous run "<prompt>"` gives it. */
  prompt?: string;
  /** The agent of that one step. */
  agent?: string;
  /** The run's inputs. Left out, as `sous check` reads a workflow, a required input with no value is no problem. */
  inputs?: Record<string, string>;
  project: string;
  home: HomePaths;
  /** The --set values, each [<step>.]<key>=<value>. */
  sets?: string[];
  /** The overseer's agent, as `--overseer <agent>` names it. */
  overseer?: string;
  /** What the programs offer. It is called once, and only when a setting needs it. */
  offers: (asked: Asked) => Promise<Offers>;
}

/** What resolvePlan gives. */
export interface Resolved {
  /** The plan, only when there is no problem. */
  plan?: Plan;
  problems: string[];
  warnings: string[];
  /** The path of each script the project's config and the plan name, from the project folder, each once: setup, teardown, then the plan's in order, nested workflows and branches included. The run engine copies them. */
  scripts: string[];
  /** The values of the run's own inputs: the given ones over the defaults. */
  inputs: Record<string, string>;
  /** Where the run works: the workflow's `place`, else worktree. */
  place: "worktree" | "folder";
  /** The files to copy into a worktree: those of the project's config, then the workflow's, each once. */
  copy: string[];
  /** The workflow's name and file. Left out for a run of a prompt. */
  workflow?: { name: string; file: string };
  /** The project's setup and teardown scripts, from its .sous/config.json. */
  setup?: string;
  teardown?: string;
  /** The overseer's settings, when the request names an overseer and there is no problem. */
  overseer?: SessionSettings;
}

/** A workflow file as resolvePlan reads it: the run's own, a nested one, or a branch of a parallel step. */
interface Frame {
  /** A number of its own, so the sessions of each frame are checked apart. */
  id: number;
  workflow: WorkflowSource;
  /** The folder its { file } texts and its workflow paths are read from. */
  dir: string;
  /** The workflow files from the run's own down to this one. */
  chain: string[];
  values: Record<string, string>;
  declared: string[];
  /** What starts each sentence of a problem in this frame's file: nothing for the run's own workflow, else the file and a colon. */
  prefix: string;
  /** False for a run of a prompt, whose text is taken as written. */
  template: boolean;
  /** The step a --set names to reach a step of this frame: its id in the run's own workflow, the parallel step's id in one of its branches. Undefined in a nested workflow, which no --set reaches. */
  setName?: (id: string) => string;
  /** The frame's context, filled, which the plan of each of its branches takes. */
  context?: string;
}

/** An agent whose settings wait for the programs' offers: the overseer's, or a step's. */
interface Layering {
  /** What starts each problem of its settings. */
  title: string;
  agent?: string;
  file?: AgentFile;
  layered: Layered;
}

/** An agent step whose settings wait for the --set values and the programs' offers. */
interface Session extends Layering {
  step: AgentStep;
  frame: Frame;
  /** "Step a", with the frame's prefix in front. */
  title: string;
  target?: SetTarget;
}

/** What resolving a request gathers as it goes. */
interface State {
  request: PlanRequest;
  /** True when no inputs were given, as `sous check` reads a workflow. */
  checking: boolean;
  problems: string[];
  warnings: string[];
  scripts: string[];
  /** The title of each parallel step, for the warning of a project with no commit. */
  parallels: string[];
  sessions: Session[];
  targets: SetTarget[];
  /** The defaults of the project's .sous/config.json and of the user's config.json. */
  project: Defaults;
  user: Defaults;
  /** Each agent read so far, by its name. Undefined when it has no file. */
  agents: Map<string, AgentFile | undefined>;
  frames: number;
  /** The overseer's agent, with its avatar. */
  overseer?: Layering & { avatar: Avatar };
  /** The names of ~/.sous/secrets.env, read the first time a step lists a secret, or the sentence that says sous cannot read it. */
  secrets?: Set<string> | string;
}

/** What a step resolves to: its plan step, and the files a reference to it may name, unknown when undefined. */
interface Step {
  step?: PlanStep;
  declares?: string[];
}

/**
 * The plan of a workflow, or of a prompt, with the problems and warnings of design 3.6. With
 * `inputs` the run's required inputs must have values. Without them, as `sous check` asks, they
 * need none. The plan is left out when there is a problem.
 */
export async function resolvePlan(request: PlanRequest): Promise<Resolved> {
  const state = newState(request);
  const result: Resolved = { problems: [], warnings: [], scripts: [], inputs: {}, place: "worktree", copy: [] };
  const config = readConfigs(state);
  if (config === undefined) return settled(state, result);
  result.copy = config.copy;
  for (const key of ["setup", "teardown"] as const) {
    const script = config[key];
    if (script === undefined) continue;
    result[key] = script;
    state.scripts.push(script);
  }
  const root = rootFrame(state, result);
  if (root === undefined) return settled(state, result);
  const { plan } = resolveFrame(state, root);
  if (request.overseer !== undefined) resolveOverseer(state, root.workflow.defaults, request.overseer);
  const overseer = await finish(state);
  return settled(state, overseer === undefined ? result : { ...result, overseer }, plan);
}

/** The state of a request that nothing is resolved of yet. */
const newState = (request: PlanRequest): State => ({ request, checking: request.inputs === undefined, problems: [], warnings: [], scripts: [], parallels: [], sessions: [], targets: [], project: {}, user: {}, agents: new Map(), frames: 0 });

/** Reads the defaults of the user's config.json and of the project's .sous/config.json into the state, and gives the project's config. Undefined when that file has a problem. */
function readConfigs(state: State): ProjectConfig | undefined {
  try {
    state.user = readConfig(state.request.home).defaults;
  } catch (error) {
    state.problems.push((error as Error).message);
  }
  const config = readProjectConfig(state.request.project, state.problems);
  if (config !== undefined) state.project = config.defaults;
  return config;
}

/** The result, with the problems, warnings and scripts each once, the warnings of git, and the plan when there is no problem. */
function settled(state: State, result: Resolved, plan?: Plan): Resolved {
  const scripts = [...new Set(state.scripts)];
  const problems = [...new Set(state.problems)];
  const warnings = [...new Set([...state.warnings, ...gitWarnings(state.request.project, scripts, state.parallels)])];
  const { overseer, ...rest } = result;
  const ok = plan !== undefined && problems.length === 0;
  return { ...(ok ? { plan } : {}), ...rest, ...(ok && overseer !== undefined ? { overseer } : {}), problems, warnings, scripts };
}

/** The frame of the run's own workflow, with its inputs bound, or of a prompt as one agent step with the id main. Undefined when there is no workflow to read. */
function rootFrame(state: State, result: Resolved): Frame | undefined {
  const { request, problems } = state;
  const base = { id: state.frames++, prefix: "", setName: (id: string) => id };
  if (request.workflow === undefined) {
    const main: StepSource = {
      id: "main",
      kind: "agent",
      title: "Step main",
      label: "step main",
      exits: [{ name: "done", to: "done" }],
      inputs: [],
      text: request.prompt ?? "",
      args: [],
      with: {},
      branches: [],
      settings: request.agent !== undefined ? { agent: request.agent } : {},
      fresh: false,
      outputs: [],
      handoff: [],
    };
    return { ...base, workflow: { name: "main", inputs: {}, defaults: {}, copy: [], steps: [main], results: {} }, dir: request.project, chain: [], values: {}, declared: [], template: false };
  }
  const name = request.workflow;
  const file = isPath(name) ? resolve(request.project, name) : findWorkflow(name, request.project, request.home);
  if (file === undefined || !isFile(file)) {
    problems.push(file === undefined ? noWorkflow(name, request.project, request.home) : `${name} is not there.`);
    return undefined;
  }
  if (extname(file) === ".md") {
    problems.push(OLD);
    return undefined;
  }
  const read = readSource(file);
  if ("problem" in read) {
    problems.push(read.problem);
    return undefined;
  }
  const parsed = readWorkflow(read.source, file);
  problems.push(...parsed.problems);
  if (parsed.workflow === undefined) return undefined;
  const { workflow } = parsed;
  result.workflow = { name: workflow.name, file };
  if (workflow.place !== undefined) result.place = workflow.place;
  result.copy = [...new Set([...result.copy, ...workflow.copy])];
  const bound = bindInputs(workflow, request.inputs);
  problems.push(...bound.problems);
  result.inputs = bound.values;
  return { ...base, workflow, dir: dirname(file), chain: [file], values: bound.values, declared: Object.keys(workflow.inputs), template: true };
}

/** The plan of a frame, and its steps as a graph. The graph's problems go in after those of the file's reading and its inputs. */
function resolveFrame(state: State, frame: Frame): { plan: Plan; nodes: Node[] } {
  const { workflow } = frame;
  const mark = state.problems.length;
  const context = workflow.context === undefined ? undefined : resolveText(state, frame, "`context`", workflow.context);
  if (context !== undefined) frame.context = context;
  const results = Object.keys(workflow.results).length ? { results: workflow.results } : {};
  const plan: Plan = { name: workflow.name, ...(context !== undefined ? { context } : {}), steps: [], ...results };
  const nodes: Node[] = [];
  const references: Reference[] = [];
  for (const source of workflow.steps) {
    const { step, declares } = resolveStep(state, frame, source);
    if (step !== undefined) plan.steps.push(step);
    nodes.push({ id: source.id, title: source.title, label: source.label, exits: source.exits, ...(source.onFail !== undefined ? { onFail: source.onFail } : {}), ...(declares !== undefined ? { declares } : {}) });
    for (const one of [source, ...source.branches]) references.push(...one.inputs.map((ref) => ({ label: one.label, ref })));
  }
  for (const [name, ref] of Object.entries(workflow.results)) references.push({ label: "`results`", ref, names: `\`results\` names ${ref} for ${name}` });
  state.problems.splice(mark, 0, ...graphProblems(nodes, references).map((problem) => frame.prefix + problem));
  return { plan, nodes };
}

/** A step of any kind. A step with none or two of the kind keys has no plan step, and the reader has named its problem. */
function resolveStep(state: State, frame: Frame, source: StepSource): Step {
  const base: StepBase = { id: source.id, exits: source.exits, inputs: source.inputs, ...(source.maxEntries !== undefined ? { maxEntries: source.maxEntries } : {}) };
  switch (source.kind) {
    case "agent":
      return resolveAgent(state, frame, source, base);
    case "approval":
      return { step: { kind: "approval", ...base, text: resolveText(state, frame, `\`approval\` of ${source.label}`, source.text) ?? "" }, declares: [] };
    case "script": {
      checkOutputs(state, frame, source);
      const command = scriptOf(state, frame, source, source.script !== undefined ? { script: source.script, args: source.args } : { run: source.run ?? "" }, source.label);
      const secrets = secretsOf([
        { from: "the step", values: source.settings },
        { from: "the workflow's defaults", values: frame.workflow.defaults },
        { from: "the defaults of .sous/config.json", values: state.project },
        { from: `the defaults of ${state.request.home.config}`, values: state.user },
      ]);
      checkSecrets(state, `${frame.prefix}${source.title}`, secrets);
      const step: ScriptStep = { kind: "script", ...base, command, ...(source.onFail !== undefined ? { onFail: source.onFail } : {}), outputs: source.outputs };
      if (secrets.length) step.secrets = secrets.map((secret) => secret.value);
      return { step, declares: source.outputs.map((output) => output.file) };
    }
    case "workflow":
      return resolveNested(state, frame, source, base);
    case "parallel":
      return resolveParallel(state, frame, source, base);
    default:
      return {};
  }
}

/**
 * A text filled with the frame's inputs, with a problem for each {{name}} that is no input, and for
 * each {{ inputs.name }} (decision 113). `where` names the text, such as `prompt` of step a.
 */
function fillText(state: State, frame: Frame, where: string, text: string): string {
  if (!frame.template) return text;
  const inputs = frame.declared.length ? `The inputs are ${joined(frame.declared)}.` : "The workflow has no inputs.";
  for (const name of placeholders(text)) if (!frame.declared.includes(name)) state.problems.push(`${frame.prefix}${where} uses {{${name}}}, which is not an input. ${inputs}`);
  for (const name of inputsForms(text)) {
    const after = frame.declared.includes(name) ? `. Write {{${name}}}.` : `, which is not an input. ${inputs}`;
    state.problems.push(`${frame.prefix}${where} uses {{ inputs.${name} }}${after}`);
  }
  return fill(text, frame.values, frame.declared);
}

/** A text as the file writes it, read from its file beside the workflow file when it is { file }, and filled. Undefined when there is none or its file is not there. */
function resolveText(state: State, frame: Frame, where: string, text: Text | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (typeof text === "string") return fillText(state, frame, where, text);
  const file = resolve(frame.dir, text.file);
  if (!isFile(file)) {
    state.problems.push(`${frame.prefix}${where} names the file ${text.file}, which is not there.`);
    return undefined;
  }
  const read = readSource(file);
  if ("problem" in read) {
    state.problems.push(read.problem);
    return undefined;
  }
  return fillText(state, frame, where, read.source);
}

/** A script of a step, its own or a handoff, with its args or its command line filled. A script file must be in the project and there. `where` names the step, or a handoff of it. */
function scriptOf(state: State, frame: Frame, source: StepSource, script: Script, where: string): Script {
  if ("run" in script) return { run: fillText(state, frame, `\`run\` of ${where}`, script.run) };
  const named = `${frame.prefix}${source.title} names the script ${script.script}`;
  if (outside(script.script)) state.problems.push(`${named}, which is outside the project. Name a script by its path from the project folder.`);
  else if (!isFile(resolve(state.request.project, script.script))) state.problems.push(`${named}, which is not there.`);
  else state.scripts.push(script.script);
  return { script: script.script, args: script.args.map((arg) => fillText(state, frame, `\`args\` of ${where}`, arg)) };
}

/**
 * A problem for each secret of `secrets` that ~/.sous/secrets.env lacks, naming the secret and the
 * layer that lists it, or a warning as `sous check` reads (triggers design 8.4). It reads the
 * file's names, never a value.
 */
function checkSecrets(state: State, title: string, secrets: Sourced[]): void {
  if (secrets.length === 0) return;
  const file = state.request.home.secrets;
  const said = state.checking ? state.warnings : state.problems;
  if (state.secrets === undefined) {
    try {
      state.secrets = secretNames(file);
    } catch (error) {
      // A file sous cannot read is said once, and no secret is then said to be missing from it.
      state.secrets = (error as Error).message;
      said.push(state.secrets);
    }
  }
  if (typeof state.secrets === "string") return;
  for (const { value, from } of secrets) {
    if (!state.secrets.has(value)) said.push(`${title}: the secret ${value}, from ${from}, is not in ${file}.`);
  }
}

/** The keyword check of design 7.4 on each output's schema. */
function checkOutputs(state: State, frame: Frame, source: StepSource): void {
  for (const output of source.outputs) {
    if (output.schema === undefined) continue;
    state.problems.push(...schemaProblems(output.schema, `output ${output.file} of ${source.label}`).map((problem) => frame.prefix + problem));
  }
}

/** The file of the agent `name`, read once per run, with its problems named the first time. Undefined when no place has one. */
function agentFile(state: State, name: string): AgentFile | undefined {
  if (state.agents.has(name)) return state.agents.get(name);
  const found = findAgent(name, state.request.project, state.request.home);
  const file = found === undefined ? undefined : readAgentFile(found.file, found.format);
  if (file !== undefined) state.problems.push(...file.problems);
  state.agents.set(name, file);
  return file;
}

/** An agent step. Its settings wait in a Session for the --set values and the programs' offers, which finish applies. */
function resolveAgent(state: State, frame: Frame, source: StepSource, base: StepBase): Step {
  const { request, problems } = state;
  const { prefix } = frame;
  const name = source.settings.agent ?? frame.workflow.defaults.agent ?? state.project.agent ?? state.user.agent;
  const file = name === undefined ? undefined : agentFile(state, name);
  if (name !== undefined && file === undefined) problems.push(`${prefix}The agent ${name} of ${source.label} has no file. sous looks for it in .sous/agents, ${request.home.agents}, and the agents folders of Claude Code and Codex.`);
  const result = layered(
    [
      { from: "the step", values: source.settings },
      ...(file !== undefined ? [{ from: `the agent file ${file.file}`, values: file.defaults }] : []),
      { from: "the workflow's defaults", values: frame.workflow.defaults },
      { from: "the defaults of .sous/config.json", values: state.project },
      { from: `the defaults of ${request.home.config}`, values: state.user },
    ],
    file?.harness,
  );
  const own = source.settings.harness;
  if (file?.harness !== undefined && own !== undefined && own !== file.harness) {
    problems.push(`${prefix}${source.title} sets the harness ${own}, and its agent file ${file.file} names ${PROGRAM_NAMES[file.harness]}. A step runs its agent file on the program the file names.`);
  }
  checkOutputs(state, frame, source);
  const session = source.session ?? source.id;
  const step: AgentStep = {
    kind: "agent",
    ...base,
    prompt: resolveText(state, frame, `\`prompt\` of ${source.label}`, source.text) ?? "",
    session,
    fresh: source.fresh,
    settings: { harness: result.harness, avatar: file?.avatar ?? pickAvatar(session) },
    outputs: source.outputs,
    handoff: source.handoff.map((script) => scriptOf(state, frame, source, script, `a handoff of ${source.label}`)),
    helpers: result.helpers,
  };
  let target: SetTarget | undefined;
  if (frame.setName !== undefined) {
    target = { step: frame.setName(source.id), harness: result.harness, ...(file?.harness !== undefined ? { fileWithHarness: { file: file.file, harness: file.harness } } : {}) };
    state.targets.push(target);
  }
  state.sessions.push({ step, frame, title: `${prefix}${source.title}`, ...(name !== undefined ? { agent: name } : {}), ...(file !== undefined ? { file } : {}), layered: result, ...(target !== undefined ? { target } : {}) });
  return { step, declares: source.outputs.map((output) => output.file) };
}

/** The overseer's agent, found as a step's is, over the layers of the run's own workflow, the project and the user. */
function resolveOverseer(state: State, defaults: Defaults, name: string): void {
  const { request } = state;
  const file = agentFile(state, name);
  if (file === undefined) {
    state.problems.push(`The overseer agent ${name} has no file. sous looks for it in .sous/agents, ${request.home.agents}, and the agents folders of Claude Code and Codex.`);
    return;
  }
  const result = layered(
    [
      { from: `the agent file ${file.file}`, values: file.defaults },
      { from: "the workflow's defaults", values: defaults },
      { from: "the defaults of .sous/config.json", values: state.project },
      { from: `the defaults of ${request.home.config}`, values: state.user },
    ],
    file.harness,
  );
  state.overseer = { title: `The overseer agent ${name}`, agent: name, file, layered: result, avatar: file.avatar ?? pickAvatar("overseer") };
}

/** The files a nested workflow ends with: those its steps that can end it declare. Unknown when one of those is. */
function endDeclares(nodes: Node[]): string[] | undefined {
  const ends = nodes.filter((node) => node.onFail === "done" || node.exits.some((exit) => exit.to === "done"));
  if (ends.some((node) => node.declares === undefined)) return undefined;
  return [...new Set(ends.flatMap((node) => node.declares!))];
}

/** A workflow step: the nested workflow, found by its name or its path, read, checked for a cycle, with the values of `with` bound, as a frame of its own. */
function resolveNested(state: State, frame: Frame, source: StepSource, base: StepBase): Step {
  const { request, problems } = state;
  const { prefix } = frame;
  const where = source.workflow;
  if (where === undefined) return {};
  const runs = `${prefix}${source.title} runs the workflow ${where}`;
  const file = isPath(where) ? resolve(frame.dir, where) : findWorkflow(where, request.project, request.home);
  if (file === undefined || !isFile(file)) {
    problems.push(file === undefined ? `${runs}, which is not in .sous/workflows or ${request.home.workflows}.` : `${runs}, which is not there.`);
    return {};
  }
  if (extname(file) === ".md") {
    problems.push(`${runs}, which is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps.`);
    return {};
  }
  if (frame.chain.includes(file)) {
    const loop = [...frame.chain.slice(frame.chain.indexOf(file)), file].map((one) => basename(one));
    problems.push(`${runs}, and a workflow cannot contain itself: ${loop.join(" runs ")}.`);
    return {};
  }
  const read = readSource(file);
  if ("problem" in read) {
    problems.push(read.problem);
    return {};
  }
  const inner = readWorkflow(read.source, file);
  const innerPrefix = `${shown(request.project, file)}: `;
  problems.push(...inner.problems.map((problem) => innerPrefix + problem));
  if (inner.workflow === undefined) return {};
  const { workflow } = inner;
  const values = bindWith(state, frame, source, workflow, innerPrefix);
  const child: Frame = { id: state.frames++, workflow, dir: dirname(file), chain: [...frame.chain, file], values, declared: Object.keys(workflow.inputs), prefix: innerPrefix, template: true };
  const { plan, nodes } = resolveFrame(state, child);
  const step: WorkflowStep = { kind: "workflow", ...base, plan };
  const declares = endDeclares(nodes);
  return declares === undefined ? { step } : { step, declares };
}

/**
 * The values of a nested workflow's inputs: each `with` value filled in the frame above, over the
 * workflow's defaults. A name the workflow has no input of, a required input left out and a value
 * of the wrong type are problems. As `sous check` reads, a value filled from an input of the run
 * has no value yet, so its type is not checked.
 */
function bindWith(state: State, frame: Frame, source: StepSource, workflow: WorkflowSource, innerPrefix: string): Record<string, string> {
  const { problems } = state;
  const label = `\`with\` of ${source.label}`;
  const given: Record<string, string> = {};
  for (const [name, value] of Object.entries(source.with)) given[name] = fillText(state, frame, label, value);
  const { values, unknown, missing, wrong } = inputValues(workflow.inputs, given);
  const names = Object.keys(workflow.inputs).join(", ") || "none";
  for (const name of unknown) problems.push(`${frame.prefix}${label} gives ${name}, which is no input of ${workflow.name}. Its inputs: ${names}.`);
  for (const name of missing) problems.push(`${frame.prefix}${label} leaves out the input ${name}, which ${workflow.name} requires.`);
  for (const { name, value, type } of wrong) {
    if (!Object.hasOwn(source.with, name)) problems.push(`${innerPrefix}The input ${name} must be ${type}, and its default is ${value}.`);
    else if (!state.checking || placeholders(source.with[name]!).length === 0) problems.push(`${frame.prefix}${label} gives ${name} the value ${value}, and the input ${name} of ${workflow.name} must be ${type}.`);
  }
  return values;
}

/** A parallel step: each branch as a frame of its own, whose plan is that one step with the context of the frame above. */
function resolveParallel(state: State, frame: Frame, source: StepSource, base: StepBase): Step {
  state.parallels.push(`${frame.prefix}${source.title}`);
  const ids = source.branches.map((branch) => branch.id);
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) state.problems.push(`${frame.prefix}${source.title} has two branches with the id ${id}. Give each branch an id of its own.`);
  const branches: ParallelStep["branches"] = [];
  let declares: string[] | undefined = [];
  for (const branch of source.branches) {
    const own: Frame = { ...frame, id: state.frames++, ...(frame.setName !== undefined ? { setName: () => source.id } : {}) };
    const resolved = resolveStep(state, own, branch);
    if (resolved.step !== undefined) branches.push({ id: branch.id, plan: { name: branch.id, ...(frame.context !== undefined ? { context: frame.context } : {}), steps: [resolved.step] } });
    declares = declares !== undefined && resolved.declares !== undefined ? [...declares, ...resolved.declares.map((file) => `${branch.id}/${file}`)] : undefined;
  }
  const step: ParallelStep = { kind: "parallel", ...base, branches };
  return declares === undefined ? { step } : { step, declares };
}

/** The program a session runs on, after a --set of its harness. */
const programOf = (session: Session): Program => session.target?.harness ?? session.layered.harness;

/** A problem for each session that steps of one frame share while they resolve to different agents or programs. */
function sessionProblems(state: State): void {
  const groups = new Map<string, Session[]>();
  for (const session of state.sessions) {
    const key = `${session.frame.id} ${session.step.session}`;
    groups.set(key, [...(groups.get(key) ?? []), session]);
  }
  for (const group of groups.values()) {
    const kinds = [...new Set(group.map((one) => `${one.agent !== undefined ? `the agent ${one.agent}` : "a plain session"} on ${PROGRAM_NAMES[programOf(one)]}`))];
    if (kinds.length < 2) continue;
    const first = group[0]!;
    const ids = [...new Set(group.map((one) => one.step.id))];
    state.problems.push(`${first.frame.prefix}The session ${first.step.session} is shared by steps ${joined(ids)}, which resolve to ${joined(kinds)}. Steps that share a session need the same agent and harness.`);
  }
}

/**
 * Applies the --set values, then checks each session and the overseer: the steps that share a
 * session, the model and the effort its layers give against what its program offers, and the
 * warnings of Codex. The programs are asked once, for what the sets and the layers' models need.
 * Gives the overseer's settings.
 */
async function finish(state: State): Promise<SessionSettings | undefined> {
  const { problems, request, overseer } = state;
  const { read, problems: refused } = readSets(request.sets ?? [], state.targets);
  problems.push(...refused);
  sessionProblems(state);
  const reached = (key: "model" | "effort") => new Set(read.filter((set) => set.key === key).flatMap((set) => set.targets));
  const setBy = { model: reached("model"), effort: reached("effort") };
  const isSet = (session: Session, key: "model" | "effort") => session.target !== undefined && setBy[key].has(session.target);
  const asked: Asked = {};
  setsAsk(read, asked);
  for (const session of state.sessions) if (session.layered.model !== undefined && !isSet(session, "model")) asked[programOf(session)] = "models";
  if (overseer?.layered.model !== undefined) asked[overseer.layered.harness] = "models";
  const offers = Object.keys(asked).length ? await request.offers(asked) : {};
  problems.push(...checkSets(read, offers));
  for (const session of state.sessions) {
    const set = {
      ...(isSet(session, "model") ? { model: session.target!.model } : {}),
      ...(isSet(session, "effort") ? { effort: session.target!.effort } : {}),
    };
    session.step.settings = settingsOf(state, session, programOf(session), set, offers, session.step.settings.avatar);
  }
  return overseer === undefined ? undefined : settingsOf(state, overseer, overseer.layered.harness, {}, offers, overseer.avatar);
}

/** The settings of an agent on `program`, with the model and effort a --set gave over its layers, and a problem for what its layers give and the program does not offer. */
function settingsOf(state: State, one: Layering, program: Program, set: { model?: string | undefined; effort?: string | undefined }, offers: Offers, avatar: Avatar): SessionSettings {
  const { layered: result, title, file } = one;
  const model = "model" in set ? set.model : result.model?.value;
  const effort = "effort" in set ? set.effort : result.effort?.value;
  const wrongModel = "model" in set || result.model === undefined ? undefined : modelProblem(program, result.model.value, offers);
  if (wrongModel !== undefined) state.problems.push(`${title}: ${wrongModel}, from ${result.model!.from}. ${modelList(program, offers)}`);
  const wrongEffort = "effort" in set || result.effort === undefined ? undefined : effortProblem(program, result.effort.value);
  if (wrongEffort !== undefined) state.problems.push(`${title}: ${wrongEffort}, from ${result.effort!.from}. ${effortList(program)}`);
  if (program === "codex") state.warnings.push(...codexWarnings(title, result.skills, result.tools));
  checkSecrets(state, title, result.secrets ?? []);
  return {
    ...(one.agent !== undefined ? { agent: one.agent } : {}),
    ...(file !== undefined ? { agentFile: file.file } : {}),
    harness: program,
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(file?.instructions !== undefined ? { instructions: file.instructions } : {}),
    ...(result.skills !== undefined ? { skills: result.skills } : {}),
    ...(result.mcpServers !== undefined ? { mcpServers: result.mcpServers } : {}),
    ...(result.tools !== undefined ? { tools: result.tools } : {}),
    ...(result.secrets !== undefined ? { secrets: result.secrets.map((secret) => secret.value) } : {}),
    avatar,
  };
}

/** What check is asked about: a workflow or an agent of the project, by its name or by its path from the project folder. */
export type CheckTarget = { project: string; name: string } | { project: string; path: string };

/** The problems and warnings of an agent file alone: the file's own, and a model or an effort its program does not offer. It runs on the program it names, else on Claude Code. */
async function checkAgent(agent: AgentFile, offersOf: PlanRequest["offers"]): Promise<{ problems: string[]; warnings: string[] }> {
  const problems = [...agent.problems];
  const program = agent.harness ?? "claude";
  const { model, effort, skills, tools } = agent.defaults;
  const offers = model !== undefined ? await offersOf({ [program]: "models" }) : {};
  const wrongModel = model === undefined ? undefined : modelProblem(program, model, offers);
  if (wrongModel !== undefined) problems.push(`${agent.file}: ${wrongModel}. ${modelList(program, offers)}`);
  const wrongEffort = effort === undefined ? undefined : effortProblem(program, effort);
  if (wrongEffort !== undefined) problems.push(`${agent.file}: ${wrongEffort}. ${effortList(program)}`);
  return { problems, warnings: program === "codex" ? codexWarnings(`The agent file ${agent.file}`, skills, tools) : [] };
}

/**
 * The problems and warnings of design 3.6 for a workflow or an agent file, as `sous check` and
 * POST /check give them. A name is a workflow first, then an agent. A path is a workflow when it
 * ends in .yaml or .yml, and an agent file when it ends in .toml, or in .md in an agents folder.
 * Another .md file is a workflow of sous 0.2.0.
 */
export async function check(target: CheckTarget, options: { home: HomePaths; offers: PlanRequest["offers"] }): Promise<{ problems: string[]; warnings: string[] }> {
  const { project } = target;
  const { home, offers } = options;
  const only = (problem: string) => ({ problems: [problem], warnings: [] });
  const workflow = async (file: string) => {
    const { problems, warnings } = await resolvePlan({ workflow: file, project, home, offers });
    return { problems, warnings };
  };
  if ("name" in target) {
    const file = findWorkflow(target.name, project, home);
    if (file !== undefined) return extname(file) === ".md" ? only(OLD) : workflow(file);
    const agent = findAgent(target.name, project, home);
    if (agent !== undefined) return checkAgent(readAgentFile(agent.file, agent.format), offers);
    const names = workflowNames(project, home);
    return only(`There is no workflow or agent ${target.name}. ${names.length ? `The workflows are ${joined(names)}.` : `There is no workflow in .sous/workflows or ${home.workflows}.`}`);
  }
  const file = resolve(project, target.path);
  if (!isFile(file)) return only(`${target.path} is not there.`);
  const ending = extname(file);
  if (ending === ".yaml" || ending === ".yml") return workflow(file);
  if (ending === ".toml" || (ending === ".md" && file.split(sep).includes("agents"))) return checkAgent(readAgentFile(file), offers);
  if (ending === ".md") return only(OLD);
  return only(`${target.path} is no workflow and no agent file. A workflow ends in .yaml or .yml, and an agent file in .md or .toml.`);
}
