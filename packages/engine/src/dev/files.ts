// The dev command's commands for files (design 14): `home`, `check <workflow or agent>` and `plan
// <workflow>`. The project is the folder the command runs in. dev.ts joins this table with the one
// of runs.ts, so the two tickets never edit the same file.

import { createHarness } from "@sous-run/harnesses";
import { Usage } from "../errors.js";
import { homePaths, readConfig, type HomePaths } from "../home.js";
import { check as checkFiles, resolvePlan } from "../resolve.js";
import { offerReader, type Program } from "../settings.js";
import { noArguments, type Command } from "./command.js";

// Imported for the ticket that calls it first. Until then this import is its importer in the
// source, which the architecture test asks of every exported value (design 13).
import { Problem } from "../errors.js";

/** Prints the home's paths as JSON. */
const home: Command = (args) => {
  noArguments("home", args);
  process.stdout.write(`${JSON.stringify(homePaths(), null, 2)}\n`);
  return 0;
};

/** What the programs offer, found with the paths the user's config.json gives, if it can be read. */
function offersOf(paths: HomePaths) {
  let config: { claudePath?: string; codexPath?: string } = {};
  try {
    config = readConfig(paths);
  } catch {
    // resolvePlan names the problem of the file. The programs are then found without its paths.
  }
  const given: Record<Program, string | undefined> = { claude: config.claudePath, codex: config.codexPath };
  return offerReader((program) => {
    const path = given[program];
    return createHarness(program, path !== undefined ? { path, setting: `${program}Path in ${paths.config}` } : {});
  });
}

/** Whether an argument names a file by its path rather than a workflow or an agent by its name. */
const byPath = (name: string): boolean => /[\\/]/.test(name) || /\.(ya?ml|md|toml)$/.test(name);

/** Prints the problems, then the warnings, of a workflow or an agent file, or `{ problems, warnings }` with --json. Exits 1 on a problem. */
const check: Command = async (args) => {
  const json = args.includes("--json");
  const rest = args.filter((arg) => arg !== "--json");
  if (rest.length !== 1 || rest[0]!.startsWith("-")) throw new Usage("check takes a workflow or an agent, by its name or its path, and --json.");
  const name = rest[0]!;
  const project = process.cwd();
  const paths = homePaths();
  const { problems, warnings } = await checkFiles(byPath(name) ? { project, path: name } : { project, name }, { home: paths, offers: offersOf(paths) });
  if (json) process.stdout.write(`${JSON.stringify({ problems, warnings }, null, 2)}\n`);
  else if (!problems.length && !warnings.length) process.stdout.write("No problems.\n");
  else process.stdout.write([...problems, ...warnings.map((warning) => `warning: ${warning}`)].map((line) => `${line}\n`).join(""));
  return problems.length ? 1 : 0;
};

/** Prints the plan of a workflow as JSON, with its inputs from --<input> <value> and its --set values. Problems and warnings go to stderr, and a problem exits 1. */
const plan: Command = async (args) => {
  const [workflow, ...rest] = args;
  const usage = "plan takes a workflow, by its name or its path, then --<input> <value> and --set <setting>.";
  if (workflow === undefined || workflow.startsWith("-")) throw new Usage(usage);
  const inputs: Record<string, string> = {};
  const sets: string[] = [];
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index]!;
    if (!/^--[^-=]/.test(flag)) throw new Usage(usage);
    const value = rest[index + 1];
    if (value === undefined) throw new Usage(`${flag} needs a value.`);
    if (flag === "--set") sets.push(value);
    else inputs[flag.slice(2)] = value;
  }
  const paths = homePaths();
  const resolved = await resolvePlan({ workflow, inputs, sets, project: process.cwd(), home: paths, offers: offersOf(paths) });
  process.stderr.write([...resolved.problems, ...resolved.warnings.map((warning) => `warning: ${warning}`)].map((line) => `${line}\n`).join(""));
  if (resolved.plan !== undefined) process.stdout.write(`${JSON.stringify(resolved.plan, null, 2)}\n`);
  return resolved.problems.length ? 1 : 0;
};

/** The commands of this file, by name. */
export const files: Record<string, Command> = { home, check, plan };
