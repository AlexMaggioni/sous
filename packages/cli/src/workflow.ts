// The team of a run, in its three sizes: one session from a prompt, a chain from names, and a
// workflow file. A workflow file is Markdown: its frontmatter declares the team, and its body is the
// brief, where {{name}} takes an input.
//
// parseWorkflow and bindInputs decide from the text they get, so `sous check` and `sous run`
// name the same problems. parseWorkflow also reads the clock, for the test that a schedule's cron
// line matches a time in the next five years. findWorkflow, findOldWorkflow and workflowNames are
// the only parts that read the disk.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { next, parseCron } from "./cron.js";

/** The person who started the run. Every member may hand to the person. */
export const PERSON = "person";
/** The end of the run. The message handed to done is the run's result. */
export const DONE = "done";
/** The member that readies a run's new worktree before the team, when the project has an agent of this name. */
export const SETUP = "setup";
/** The member --overseer adds, which answers the team's questions in the person's place. */
export const OVERSEER = "overseer";

export interface Route {
  /** A shell command that runs when the handoff is called. The handoff goes through only when it passes. */
  run?: string;
  /** On a route to the person: the person must approve, so even a hands-off run waits there. */
  approval?: boolean;
}

export interface Member {
  /** The agent file, when it is not the member's name. */
  agent?: string;
  model?: string;
  effort?: string;
  /** The program a member with no agent file runs its plain session on. */
  harness?: "claude" | "codex";
  /** Each handoff to the member starts a new session. */
  fresh: boolean;
  /** The routes: who the member may hand to, besides the person. */
  to: Record<string, Route>;
  /** The route a handoff with no `to` takes, when the member has one. */
  next?: string;
  /** false: the member has no start tool, so it starts no helpers. */
  helpers?: false;
  /** The sous commands the member may call: false or [] for none. With no line, the team's line holds. */
  sous?: false | string[];
  /** worktree: the member works in a worktree of its own, branched from the run's folder at its first turn. */
  place?: "worktree";
}

export interface Team {
  /** The member that gets the brief. */
  start: string;
  members: Record<string, Member>;
  /** The sous commands each member with no line of its own may call: false or [] for none. With no line, any. */
  sous?: false | string[];
}

export interface InputSpec {
  type?: string;
  required: boolean;
  default?: string;
  description?: string;
}

/** A workflow's `on:` block: when its schedule fires a run, and how. */
export interface OnBlock {
  /** The cron line, as the file gives it. */
  schedule: string;
  /** The fired run's inputs, each value as its string. {} when the block leaves them out. */
  inputs: Record<string, string>;
  /** As sous run --hands-off. False when the block leaves it out. */
  handsOff: boolean;
  /** As sous run --overseer <agent>. */
  overseer?: string;
}

export interface Workflow {
  name: string;
  file: string;
  /** The frontmatter's description, shown on the page. */
  description?: string;
  inputs: Record<string, InputSpec>;
  /** worktree: a new git worktree for the run. folder: the project folder. worktree when the file does not say. */
  place: "worktree" | "folder";
  /** The file names its place. A helper works in its starter's folder unless its workflow says worktree. */
  placeSaid: boolean;
  /** Files git ignores to copy from the project into a new worktree, by their path from the project. */
  copy: string[];
  team: Team;
  /** The body, with {{name}} where an input goes. */
  brief: string;
  /** The schedule, when the file has an `on:` block. */
  on?: OnBlock;
}

const TOP_KEYS = ["name", "description", "inputs", "place", "copy", "start", "team", "sous", "on"];
const ON_KEYS = ["schedule", "inputs", "hands_off", "overseer"];
const MEMBER_KEYS = ["agent", "model", "effort", "harness", "fresh", "helpers", "place", "sous", "to"];
/** The words a `sous:` line takes: the commands main.ts dispatches, other than the internal _worker. */
const SOUS_COMMANDS = [
  "run",
  "wait",
  "status",
  "log",
  "tell",
  "approve",
  "join",
  "stop",
  "resume",
  "discard",
  "check",
  "catalog",
  "serve",
  "schedule",
  "service",
  "skill",
  "help",
  "version",
];
const ROUTE_KEYS = ["run", "approval"];
const INPUT_KEYS = ["type", "required", "default", "description"];
const RESERVED = [PERSON, DONE];
const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

/** The team of a prompt alone: one member, `agent`, whose only route is done. */
export function promptTeam(): Team {
  return { start: "agent", members: { agent: { fresh: false, to: { [DONE]: {} }, next: DONE } } };
}

/**
 * The team of `--team a,b,c`: the order is the default route, and the last member's default is
 * done. Any member may hand to any other, to the person or to done.
 */
export function teamOfNames(names: string[]): { team?: Team; problems: string[] } {
  const problems: string[] = [];
  if (names.length === 0) problems.push("--team needs at least one name.");
  for (const name of names) if (RESERVED.includes(name)) problems.push(`${name} is a reserved name, not a member.`);
  const dupes = names.filter((name, index) => names.indexOf(name) !== index);
  if (dupes.length) problems.push(`--team names ${dupes[0]} twice.`);
  if (problems.length) return { problems };
  const members: Record<string, Member> = {};
  names.forEach((name, index) => {
    const to: Record<string, Route> = {};
    for (const other of names) if (other !== name) to[other] = {};
    to[DONE] = {};
    members[name] = { fresh: false, to, next: names[index + 1] ?? DONE };
  });
  return { team: { start: names[0]!, members }, problems };
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function unknownKeys(where: string, value: Record<string, unknown>, known: string[], problems: string[]): void {
  for (const key of Object.keys(value)) if (!known.includes(key)) problems.push(`${where} has an unknown key \`${key}\`. It takes ${known.join(", ")}.`);
}

function text(where: string, value: unknown, problems: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "number") return String(value);
  problems.push(`${where} must be a text.`);
  return undefined;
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

/**
 * A `sous:` line: false, or a list of words from SOUS_COMMANDS, kept as given. Undefined when the
 * key is missing. `where` is "" for the top line, or "in member <name> " for a member's.
 */
function readSousLine(where: string, value: unknown, problems: string[]): false | string[] | undefined {
  if (value === undefined) return undefined;
  if (value === false) return false;
  if (!Array.isArray(value) || value.some((word) => typeof word !== "string")) {
    problems.push(`sous: ${where}takes false or a list of sous commands.`);
    return undefined;
  }
  const commands = `The commands are ${SOUS_COMMANDS.slice(0, -1).join(", ")} and ${SOUS_COMMANDS.at(-1)}.`;
  for (const word of value as string[]) if (!SOUS_COMMANDS.includes(word)) problems.push(`sous: ${where}names ${word}, which is not a sous command. ${commands}`);
  return [...(value as string[])];
}

function readInputs(value: unknown, problems: string[]): Record<string, InputSpec> {
  const inputs: Record<string, InputSpec> = {};
  if (value === undefined || value === null) return inputs;
  if (!isMap(value)) {
    problems.push("`inputs` must be a map from an input's name to its options.");
    return inputs;
  }
  for (const [name, options] of Object.entries(value)) {
    if (name === "place") problems.push("The input place has the name of a sous run flag, so --place cannot give it. Rename it.");
    const spec: InputSpec = { required: false };
    if (options !== null && options !== undefined) {
      if (!isMap(options)) {
        problems.push(`Input ${name} must be a map of options, such as { required: true }.`);
        continue;
      }
      unknownKeys(`Input ${name}`, options, INPUT_KEYS, problems);
      if (options.required !== undefined && typeof options.required !== "boolean") problems.push(`\`required\` of input ${name} must be true or false.`);
      spec.required = options.required === true;
      const type = text(`\`type\` of input ${name}`, options.type, problems);
      const given = text(`\`default\` of input ${name}`, options.default, problems);
      const description = text(`\`description\` of input ${name}`, options.description, problems);
      if (type !== undefined) spec.type = type;
      if (given !== undefined) spec.default = given;
      if (description !== undefined) spec.description = description;
    }
    inputs[name] = spec;
  }
  return inputs;
}

function readRoutes(name: string, value: unknown, problems: string[]): Record<string, Route> {
  const to: Record<string, Route> = {};
  if (value === undefined || value === null) return to;
  if (Array.isArray(value)) {
    for (const target of value) {
      if (typeof target === "string") to[target] = {};
      else problems.push(`\`to\` of ${name} lists something that is not a name.`);
    }
    return to;
  }
  if (!isMap(value)) {
    problems.push(`\`to\` of ${name} must be a list of names or a map from a name to route options.`);
    return to;
  }
  for (const [target, options] of Object.entries(value)) {
    const route: Route = {};
    if (options !== null && options !== undefined) {
      if (!isMap(options)) {
        problems.push(`The route from ${name} to ${target} must be a map of options, such as { run: scripts/checks.sh }.`);
        continue;
      }
      unknownKeys(`The route from ${name} to ${target}`, options, ROUTE_KEYS, problems);
      const run = text(`\`run\` on the route from ${name} to ${target}`, options.run, problems);
      if (run !== undefined && run.trim()) route.run = run;
      if (options.approval !== undefined) {
        if (typeof options.approval !== "boolean") problems.push(`\`approval\` on the route from ${name} to ${target} must be true or false.`);
        else if (target !== PERSON) problems.push(`\`approval\` goes only on a route to ${PERSON}, not on the route from ${name} to ${target}.`);
        else if (options.approval) route.approval = true;
      }
    }
    to[target] = route;
  }
  return to;
}

function readMember(name: string, value: unknown, problems: string[]): Member {
  const options = isMap(value) ? value : {};
  if (value !== null && value !== undefined && !isMap(value)) problems.push(`Member ${name} must be a map of options.`);
  unknownKeys(`Member ${name}`, options, MEMBER_KEYS, problems);
  if (options.fresh !== undefined && typeof options.fresh !== "boolean") problems.push(`\`fresh\` of ${name} must be true or false.`);
  if (options.helpers !== undefined && typeof options.helpers !== "boolean") problems.push(`\`helpers\` of ${name} must be true or false.`);
  const member: Member = { fresh: options.fresh === true, to: readRoutes(name, options.to, problems) };
  if (options.helpers === false) member.helpers = false;
  const sous = readSousLine(`in member ${name} `, options.sous, problems);
  if (sous !== undefined) member.sous = sous;
  if (options.place !== undefined && !isPlace(options.place)) problems.push(`\`place\` of ${name} must be worktree or folder.`);
  if (options.place === "worktree") member.place = "worktree";
  for (const key of ["agent", "model", "effort"] as const) {
    const value = text(`\`${key}\` of ${name}`, options[key], problems);
    if (value !== undefined) member[key] = value;
  }
  if (options.harness === "claude" || options.harness === "codex") member.harness = options.harness;
  else if (options.harness !== undefined) problems.push(`\`harness\` of ${name} must be claude or codex.`);
  const routes = Object.keys(member.to);
  if (routes.length === 1) member.next = routes[0];
  return member;
}

function readTeam(value: unknown, start: unknown, problems: string[]): Team {
  const members: Record<string, Member> = {};
  if (!isMap(value) || Object.keys(value).length === 0) {
    problems.push("`team` must be a map from each member's name to its options.");
    return { start: "", members };
  }
  for (const [name, options] of Object.entries(value)) {
    if (RESERVED.includes(name)) problems.push(`${name} is a reserved name, not a member.`);
    members[name] = readMember(name, options, problems);
  }
  const names = Object.keys(members);
  const known = `Members: ${names.join(", ")}. Every member may also hand to ${PERSON} and ${DONE}.`;
  for (const [name, member] of Object.entries(members)) {
    if (Object.keys(member.to).length === 0) problems.push(`${name} has no routes. Give it \`to\`.`);
    for (const target of Object.keys(member.to)) {
      if (!names.includes(target) && !RESERVED.includes(target)) problems.push(`${name} hands to ${target}, which is not a member. ${known}`);
    }
  }
  if (!Object.values(members).some((member) => Object.hasOwn(member.to, DONE))) problems.push(`No member hands to ${DONE}, so the run can never end.`);
  let first = typeof start === "string" ? start : undefined;
  if (start === undefined && names.length === 1) first = names[0];
  if (first === undefined) problems.push("There is no `start`. Name the member that gets the brief.");
  else if (!names.includes(first)) problems.push(`\`start\` names ${first}, which is not a member. ${known}`);
  return { start: first ?? "", members };
}

/**
 * The shape of an `on:` block: the block, or undefined with each problem of its shape. An unknown
 * key is a problem that leaves the block as it is. Undefined, with no problem, when there is no
 * block. A key given with no value is YAML's null, a problem as any other wrong value.
 */
function readOnShape(value: unknown, problems: string[]): OnBlock | undefined {
  if (value === undefined) return undefined;
  if (!isMap(value)) {
    problems.push("on: takes a map with a schedule key.");
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!ON_KEYS.includes(key)) problems.push(`on: has the key ${key}, which is not one of ${ON_KEYS.slice(0, -1).join(", ")} and ${ON_KEYS.at(-1)}.`);
  }
  const before = problems.length;
  const { schedule, inputs = {}, hands_off: handsOff = false, overseer } = value;
  if (typeof schedule !== "string") problems.push('on.schedule is missing. It takes a cron line, such as "0 * * * *".');
  const scalar = (item: unknown) => typeof item === "string" || typeof item === "number" || typeof item === "boolean";
  if (!isMap(inputs) || !Object.values(inputs).every(scalar)) problems.push("on.inputs takes a map of names to strings, numbers, or true and false.");
  if (typeof handsOff !== "boolean") problems.push("on.hands_off must be true or false.");
  if (overseer !== undefined && (typeof overseer !== "string" || !overseer.trim())) problems.push("on.overseer takes an agent's name.");
  if (problems.length > before) return undefined;
  const given = Object.entries(inputs as Record<string, unknown>).map(([name, item]) => [name, String(item)]);
  const block: OnBlock = { schedule: schedule as string, inputs: Object.fromEntries(given), handsOff: handsOff as boolean };
  if (overseer !== undefined) block.overseer = overseer as string;
  return block;
}

/**
 * The problems of an `on:` block of the right shape: its cron line, a line that matches no time in
 * the next five years, its inputs as bindInputs binds them, and an overseer the team cannot add.
 */
function checkOn(on: OnBlock, workflow: Pick<Workflow, "name" | "inputs" | "brief" | "team">, problems: string[]): void {
  const read = parseCron(on.schedule);
  if ("problem" in read) problems.push(`on.schedule: ${read.problem}`);
  else if (next(read.cron, new Date()) === undefined) problems.push("on.schedule matches no time in the next five years.");
  for (const problem of bindInputs(workflow, on.inputs).problems) problems.push(`on.inputs: ${problem}`);
  if (on.overseer !== undefined && Object.hasOwn(workflow.team.members, OVERSEER)) {
    problems.push(`on: has ${OVERSEER}, and the team has a member named ${OVERSEER}, so it cannot add one.`);
  }
}

/** What parseWorkflow gives. */
export interface ParsedWorkflow {
  /** There when no problem is. */
  workflow?: Workflow;
  /** The workflow's name, also for a file with problems: its `name` key when that is text, else the file's name without .md. */
  name: string;
  /** There whenever the frontmatter is a map, so a check can name a missing input of a file with other problems. */
  inputs: Record<string, InputSpec>;
  /** There whenever the frontmatter is a map and the `on:` block has the right shape, so the hold can compare it. */
  on?: OnBlock;
  /** There whenever the frontmatter is a map, so a check can name a harness line on an agent file in a file with other problems. */
  team?: Team;
  /** False when the file has no frontmatter, or it is not YAML, or not a map. The first problem says which. */
  frontmatter: boolean;
  problems: string[];
}

/**
 * The workflow a file's text declares, and every problem found in it, those of its `on:` block
 * among them. The workflow is there when no problem is.
 */
export function parseWorkflow(source: string, file: string): ParsedWorkflow {
  const named = basename(file).replace(/\.md$/, "");
  const match = FRONTMATTER.exec(source);
  if (!match) return { name: named, inputs: {}, frontmatter: false, problems: ["The file has no frontmatter. It must start with a line `---`, the team, and another `---`."] };
  let data: unknown;
  try {
    data = parseYaml(match[1]!);
  } catch (error) {
    return { name: named, inputs: {}, frontmatter: false, problems: [`The frontmatter is not valid YAML: ${(error as Error).message.split("\n")[0]}`] };
  }
  if (!isMap(data)) return { name: named, inputs: {}, frontmatter: false, problems: ["The frontmatter must be a map of keys, such as team and start."] };
  const problems: string[] = [];
  unknownKeys("The frontmatter", data, TOP_KEYS, problems);
  const place = data.place ?? "worktree";
  if (!isPlace(place)) problems.push("`place` must be worktree or folder.");
  const copy = readCopy("`copy`", data.copy, problems);
  const inputs = readInputs(data.inputs, problems);
  const team = readTeam(data.team, data.start, problems);
  const sous = readSousLine("", data.sous, problems);
  if (sous !== undefined) team.sous = sous;
  const brief = (match[2] ?? "").trim();
  if (!brief) problems.push("The brief is empty. Write the run's task below the frontmatter.");
  for (const [, name] of brief.matchAll(PLACEHOLDER)) {
    if (!Object.hasOwn(inputs, name!)) problems.push(`The brief uses {{${name}}}, which is not a declared input.`);
  }
  const name = text("`name`", data.name, problems) ?? named;
  const description = text("`description`", data.description, problems);
  const on = readOnShape(data.on, problems);
  if (on) checkOn(on, { name, inputs, brief, team }, problems);
  const read = { name, inputs, ...(on ? { on } : {}), team, frontmatter: true };
  if (problems.length) return { ...read, problems: [...new Set(problems)] };
  const workflow: Workflow = { name, file, ...(description === undefined ? {} : { description }), inputs, place: place as Workflow["place"], placeSaid: data.place !== undefined, copy, team, brief, ...(on ? { on } : {}) };
  return { workflow, ...read, problems };
}

/** Whether a word is a place a run works in: worktree or folder. */
export const isPlace = (word: unknown): word is Workflow["place"] => word === "worktree" || word === "folder";

/** True when `value` is a run's given inputs: an object whose values are all strings. */
export function isInputs(value: unknown): value is Record<string, string> {
  return isMap(value) && Object.values(value).every((one) => typeof one === "string");
}

/**
 * The run's inputs: the given ones over the defaults, the brief they fill, and what is missing or
 * unknown. missing names the required inputs that have no value.
 */
export function bindInputs(
  workflow: Pick<Workflow, "name" | "inputs" | "brief">,
  given: Record<string, string>,
): { inputs: Record<string, string>; brief: string; problems: string[]; missing: string[] } {
  const problems: string[] = [];
  const missing: string[] = [];
  const inputs: Record<string, string> = {};
  for (const name of Object.keys(given)) {
    if (!Object.hasOwn(workflow.inputs, name)) problems.push(`${workflow.name} has no input ${name}. Its inputs: ${Object.keys(workflow.inputs).join(", ") || "none"}.`);
  }
  for (const [name, spec] of Object.entries(workflow.inputs)) {
    const value = (Object.hasOwn(given, name) ? given[name] : undefined) ?? spec.default;
    if (value !== undefined) inputs[name] = value;
    else if (spec.required) {
      problems.push(`The input ${name} is required. Give it as --${name} <value>.`);
      missing.push(name);
    }
  }
  const brief = workflow.brief.replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(workflow.inputs, name) ? (Object.hasOwn(inputs, name) ? inputs[name]! : "") : whole));
  return { inputs, brief, problems, missing };
}

/** The folders findWorkflow reads a workflow from by its name: the project's .sous/workflows, then the home's workflows. */
const workflowFolders = (projectDir: string, homeWorkflows: string): string[] => [join(projectDir, ".sous", "workflows"), homeWorkflows];

/**
 * Whether a run's workflow file is in neither of workflowFolders, such as a file a member wrote and
 * started by its path: the workflow was made for that run.
 */
export const madeForRun = (file: string, projectDir: string, homeWorkflows: string): boolean => !workflowFolders(projectDir, homeWorkflows).some((dir) => resolve(dir) === dirname(resolve(file)));

/**
 * The workflow file a name stands for: a path to an existing .md file, else
 * <project>/.sous/workflows/<name>.md, else <home>/workflows/<name>.md. Undefined when none exists.
 */
export function findWorkflow(name: string, projectDir: string, homeWorkflows: string): string | undefined {
  if (name.endsWith(".md")) {
    const file = isAbsolute(name) ? name : resolve(name);
    return existsSync(file) ? file : undefined;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
  return workflowFolders(projectDir, homeWorkflows)
    .map((dir) => join(dir, `${name}.md`))
    .find((file) => existsSync(file));
}

/**
 * The names of the workflows findWorkflow finds by name: the .md files of
 * <project>/.sous/workflows, then of <home>/workflows, each folder's sorted, each name once. A
 * missing folder has none.
 */
export function workflowNames(projectDir: string, homeWorkflows: string): string[] {
  const names = workflowFolders(projectDir, homeWorkflows).flatMap((dir) => {
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      return [];
    }
    return files
      .filter((file) => file.endsWith(".md") && isFile(join(dir, file)))
      .map((file) => file.slice(0, -".md".length))
      .filter((name) => /^[A-Za-z0-9._-]+$/.test(name))
      .sort();
  });
  return [...new Set(names)];
}

/** The endings of a workflow file of the old sous, in the order it looked for them. */
const OLD_ENDINGS = [".workflow.js", ".workflow.mjs", ".js", ".mjs"];

/**
 * The JavaScript workflow of the old sous that a name stands for, where the old sous looked: a file
 * <name>.workflow.js, <name>.workflow.mjs, <name>.js or <name>.mjs in the same two folders, else
 * the path of a .js or .mjs file with a line that starts `export const meta`, which the old sous
 * required as a workflow's first statement. A folder, or a .js file without that line, is not one.
 * This sous runs none of them.
 */
export function findOldWorkflow(name: string, projectDir: string, homeWorkflows: string): string | undefined {
  if (/\.m?js$/.test(name)) {
    const file = isAbsolute(name) ? name : resolve(name);
    return isFile(file) && declaresMeta(file) ? file : undefined;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
  const dirs = [join(projectDir, ".sous", "workflows"), homeWorkflows];
  return dirs.flatMap((dir) => OLD_ENDINGS.map((ending) => join(dir, `${name}${ending}`))).find(isFile);
}

/** True when the file has a line that starts `export const meta`. A file it cannot read has none. */
function declaresMeta(file: string): boolean {
  try {
    return /^export\s+const\s+meta\b/m.test(readFileSync(file, "utf8"));
  } catch {
    return false;
  }
}

/** True when the path is a file, or a link to one. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Puts the setup member first in the team. It hands to the team's start member, which is also where
 * a handoff with no `to` goes, or to the person, as every member may.
 */
export function addSetup(team: Team): void {
  team.members = { [SETUP]: { agent: SETUP, fresh: false, to: { [team.start]: {} }, next: team.start }, ...team.members };
}
