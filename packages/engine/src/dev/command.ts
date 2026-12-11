// What a command of the dev command is, the check of a command that takes no arguments, and what
// the programs offer, which the commands that resolve a workflow check a model against.

import { createHarness } from "@sous-run/harnesses";
import { Usage } from "../errors.js";
import { readConfig, type HomePaths } from "../home.js";
import { offerReader, type Program } from "../settings.js";

/**
 * A command of the dev command. It takes the words after its name, prints its answer, and gives
 * its exit code. A wrong call throws a Usage, which exits 2.
 */
export type Command = (args: string[]) => number | Promise<number>;

/** Throws a Usage when the command `name`, which takes no arguments, gets some. */
export function noArguments(name: string, args: string[]): void {
  if (args.length) throw new Usage(`${name} takes no arguments.`);
}

/** What the programs offer, found with the paths the user's config.json gives, if it can be read. */
export function offersOf(paths: HomePaths) {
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
