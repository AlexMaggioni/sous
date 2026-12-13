// What resolve.ts reads from the project folder and the home, other than the workflow files
// themselves: where a workflow of a name is (design 3.5), the names of the workflows, the
// project's .sous/config.json, whether a script is there, and what git says of the scripts and
// parallel steps of a plan (the warnings of design 3.6).

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { joined, unreadable } from "./errors.js";
import { isConcurrency, readConfig, readDefaults, type Defaults, type HomePaths } from "./home.js";
import { readCopy } from "./workflow.js";

/** The sentence of design 3.5 for a workflow file of sous 0.2.0. */
export const OLD = "This is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps. `sous init` writes an example.";

/** Whether `file` is there and is a file. */
export const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile();

/** The text of `file`, or the sentence that says why it cannot be read. */
export function readSource(file: string): { source: string } | { problem: string } {
  try {
    return { source: readFileSync(file, "utf8") };
  } catch (error) {
    return { problem: unreadable(file, error) };
  }
}

/** Whether a workflow is named by its path rather than by its name: it holds a slash, or ends in .yaml or .yml. */
export const isPath = (name: string): boolean => /[\\/]/.test(name) || /\.ya?ml$/.test(name);

/** The folders a workflow's name is looked for in, in order: the project's, then the home's. Without a project, the home's alone. */
const folders = (project: string | undefined, home: HomePaths): string[] => [...(project === undefined ? [] : [join(project, ".sous", "workflows")]), home.workflows];

/**
 * The file of the workflow `name`: <name>.yaml, <name>.yml or <name>.md in the project's
 * .sous/workflows, then in the home's workflows. A .md file is a workflow of sous 0.2.0, which the
 * caller names with OLD. Undefined when no folder has one.
 */
export function findWorkflow(name: string, project: string | undefined, home: HomePaths): string | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return undefined;
  for (const dir of folders(project, home))
    for (const ending of [".yaml", ".yml", ".md"]) {
      const file = join(dir, `${name}${ending}`);
      if (isFile(file)) return file;
    }
  return undefined;
}

/** The names of the YAML workflows of the project and the home, each once, sorted. */
export function workflowNames(project: string | undefined, home: HomePaths): string[] {
  const names = new Set<string>();
  for (const dir of folders(project, home)) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) if (/\.ya?ml$/.test(entry) && isFile(join(dir, entry))) names.add(entry.replace(/\.ya?ml$/, ""));
  }
  return [...names].sort();
}

/** The sentence for a workflow name no folder has, with the names that are there. */
export function noWorkflow(name: string, project: string, home: HomePaths): string {
  const names = workflowNames(project, home);
  return `There is no workflow ${name} in .sous/workflows or ${home.workflows}.${names.length ? ` The workflows are ${joined(names)}.` : ""}`;
}

/** Whether a script's path leaves the project: absolute, or through .. */
export const outside = (path: string): boolean => isAbsolute(path) || path.split(/[\\/]/).includes("..");

/** The words that name a file in a sentence: its path from the project when it is inside, else its full path. */
export function shown(project: string, file: string): string {
  const path = relative(project, file);
  return path && !path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path) ? path : file;
}

/** What the project's .sous/config.json gives a run. */
export interface ProjectConfig {
  defaults: Defaults;
  copy: string[];
  setup?: string;
  teardown?: string;
  /** How many runs of the project may work at once. */
  concurrency?: number;
}

/**
 * The project's .sous/config.json, with a problem for each value sous cannot use. A file that is
 * no JSON or no object gives undefined with its one problem, and the caller stops there. Keys sous
 * does not read are left alone.
 */
export function readProjectConfig(project: string, problems: string[]): ProjectConfig | undefined {
  const file = join(project, ".sous", "config.json");
  const config: ProjectConfig = { defaults: {}, copy: [] };
  if (!existsSync(file)) return config;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    problems.push(error instanceof SyntaxError ? `${file} is not JSON: ${error.message}` : unreadable(file, error));
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    problems.push(`${file} must hold a JSON object.`);
    return undefined;
  }
  const values = data as Record<string, unknown>;
  if (values.defaults !== undefined) {
    try {
      config.defaults = readDefaults(values.defaults, "defaults", file);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  config.copy = readCopy(`\`copy\` in ${file}`, values.copy, problems);
  for (const key of ["setup", "teardown"] as const) {
    const path = values[key];
    if (path === undefined || path === null) continue;
    if (typeof path !== "string" || !path) problems.push(`\`${key}\` in ${file} must be the path of a script from the project folder.`);
    else if (outside(path)) problems.push(`\`${key}\` in ${file} names ${path}, which is outside the project. Name a script by its path from the project folder.`);
    else if (!isFile(join(project, path))) problems.push(`\`${key}\` in ${file} names ${path}, which is not there.`);
    else config[key] = path;
  }
  if (values.concurrency !== undefined) {
    if (isConcurrency(values.concurrency)) config.concurrency = values.concurrency;
    else problems.push(`\`concurrency\` in ${file} must be a whole number of at least 1.`);
  }
  return config;
}

/** The cap of a project when neither its .sous/config.json nor the person's config.json sets one. */
const CAP = 3;

/**
 * How many runs of the project may work at once (triggers design 9.5): `concurrency` in its
 * .sous/config.json, else in the home's config.json, else 3. It is read at each call, so a change
 * to either file counts at the next start or look. A file that cannot be read, or a bad value,
 * counts as unset here: the start of a run reports the project's problems, and readConfig the
 * home's.
 */
export function projectCap(home: HomePaths, project: string): number {
  const own = readProjectConfig(project, [])?.concurrency;
  if (own !== undefined) return own;
  try {
    return readConfig(home).concurrency ?? CAP;
  } catch {
    return CAP;
  }
}

const git = (project: string, args: string[]): boolean => spawnSync("git", ["-C", project, ...args], { stdio: "ignore" }).status === 0;

/**
 * The warnings of design 3.6 that git decides. With no commit in the project, each parallel step
 * (by its title) cannot give its branches worktrees, and each script comes from the project folder.
 * With one, each script the last commit lacks comes from the project folder.
 */
export function gitWarnings(project: string, scripts: string[], parallels: string[]): string[] {
  if (!scripts.length && !parallels.length) return [];
  if (!git(project, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])) {
    return [
      ...parallels.map((title) => `${title} is a parallel step, and the project is no git repository with a commit. A parallel step gives each branch a worktree, which needs a git repository with a commit.`),
      ...scripts.map((script) => `The project is no git repository with a commit, so sous copies the script ${script} from the project folder.`),
    ];
  }
  return scripts.filter((script) => !git(project, ["cat-file", "-e", `HEAD:./${script}`])).map((script) => `The last commit lacks the script ${script}, so sous copies it from the project folder.`);
}
