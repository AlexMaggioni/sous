// The commands about a project's files and the machine: check, catalog, init and doctor (design
// 10.1 and 11). Each calls the API with the folder sous2 runs in as the project, and prints the
// answer, in text or with --json as the API gave it.

import type { Catalog, CheckRequest } from "@sous-run/sdk";
import { noArguments, parse, Usage } from "./args.js";
import { client } from "./home.js";
import { json, out } from "./show.js";
import type { Command } from "./runs.js";

/** A word that names a file by its path: it has a slash, or the ending of a workflow or an agent file. */
const isFilePath = (word: string) => /[\\/]/.test(word) || /\.(ya?ml|md|toml)$/.test(word);

/** What `check` asks the API: the file by its path or by its name, in this project. */
export const checkRequest = (project: string, what: string): CheckRequest => (isFilePath(what) ? { project, path: what } : { project, name: what });

/** Names the problems, then the warnings, of a workflow or an agent file. Exits 1 on a problem. */
export const check: Command = async (args) => {
  const parsed = parse(args, { json: false });
  if (parsed.positionals.length !== 1) throw new Usage("check takes a workflow or an agent, by its name or its path, and --json.");
  const result = await (await client()).check(checkRequest(process.cwd(), parsed.positionals[0]!));
  if (parsed.options.json) json(result);
  else if (!result.problems.length && !result.warnings.length) out("No problems.");
  else out([...result.problems, ...result.warnings.map((warning) => `warning: ${warning}`)].join("\n"));
  return result.problems.length ? 1 : 0;
};

/** The lines of the catalog in text: the programs, the workflows with their inputs, the agents, the skills and the MCP servers. */
function catalogText(catalog: Catalog): string {
  const program = (one: Catalog["harnesses"][number]) =>
    one.ready
      ? `  ${one.name}  ready${one.version ? `, version ${one.version}` : ""}${one.models.length ? `, models ${one.models.join(", ")}` : ""}${one.efforts.length ? `, efforts ${one.efforts.join(", ")}` : ""}`
      : `  ${one.name}  not ready${one.problem ? `: ${one.problem}` : ""}`;
  const input = (one: Catalog["workflows"][number]["inputs"][number]) => (one.required ? `--${one.name} <value>` : `[--${one.name} <value>]`);
  const line = (...parts: Array<string | undefined>) => `  ${parts.filter((part) => part).join("  ")}`;
  const lines = ["Programs:", ...catalog.harnesses.map(program), "Workflows:"];
  lines.push(...(catalog.workflows.length ? catalog.workflows.map((one) => line(one.name, one.inputs.map(input).join(" "), one.description)) : ["  none"]));
  lines.push("Agents:", ...(catalog.agents.length ? catalog.agents.map((one) => line(one.name, one.harness, one.description)) : ["  none"]));
  if (catalog.skills.length) lines.push("Skills:", ...catalog.skills.map((one) => line(one.name, one.harness, one.description)));
  if (catalog.mcp.length) lines.push("MCP servers:", ...catalog.mcp.map((one) => line(one.name, one.harness, one.kind)));
  return lines.join("\n");
}

/** Lists what a run here can use: the programs, the workflows, the agents, the skills and the MCP servers. */
export const catalog: Command = async (args) => {
  const parsed = parse(args, { json: false });
  noArguments(parsed, "catalog");
  const answer = await (await client()).catalog({ project: process.cwd() });
  if (parsed.options.json) json(answer);
  else out(catalogText(answer));
  return 0;
};

/** The two commands to type after init. */
const NEXT = ["Type these next:", "  sous2 check ticket", '  sous2 run ticket --ticket "<text>"'];

/** Writes the example workflow into the project, never over a file that is there. */
export const init: Command = async (args) => {
  noArguments(parse(args, {}), "init");
  const { files } = await (await client()).init({ project: process.cwd() });
  const wrote = files.length ? ["sous2 init wrote these files:", ...files.map((file) => `  ${file}`)] : ["sous2 init wrote no file, since each was there already."];
  out([...wrote, ...NEXT].join("\n"));
  return 0;
};

/** Says whether this machine is ready to run, one line per check. Exits 1 when a check failed. */
export const doctor: Command = async (args) => {
  const parsed = parse(args, { json: false });
  noArguments(parsed, "doctor");
  const answer = await (await client()).doctor();
  if (parsed.options.json) json(answer);
  else out(answer.checks.map((one) => `${one.name}: ${one.text}`).join("\n"));
  return answer.ok ? 0 : 1;
};
