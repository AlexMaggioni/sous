// What a command of the dev command is, and the check of a command that takes no arguments.

import { Usage } from "../errors.js";

/**
 * A command of the dev command. It takes the words after its name, prints its answer, and gives
 * its exit code. A wrong call throws a Usage, which exits 2.
 */
export type Command = (args: string[]) => number | Promise<number>;

/** Throws a Usage when the command `name`, which takes no arguments, gets some. */
export function noArguments(name: string, args: string[]): void {
  if (args.length) throw new Usage(`${name} takes no arguments.`);
}
