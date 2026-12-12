#!/usr/bin/env node
// The bin of sous2: runs the command its words name, and exits with the code it gives. A wrong
// call exits 2, and so do a run that does not exist and a call the API takes as wrong (400). Any
// other failure exits 1. Each prints what went wrong after "sous2: " on stderr.

import { SousError } from "@sous-run/sdk/node";
import { joined, Usage } from "./args.js";
import { commandOf, COMMANDS } from "./main.js";
import { err } from "./show.js";

/** The words before `--`, where --help and -h ask for the help. */
const optionsOf = (args: string[]) => (args.includes("--") ? args.slice(0, args.indexOf("--")) : args);

/** Runs the command the words name, and gives its exit code. */
async function main(args: string[]): Promise<number> {
  try {
    const asked = optionsOf(args).some((word) => word === "--help" || word === "-h");
    const [name, ...rest] = asked ? ["help"] : args;
    if (name === undefined) throw new Usage(`Name a command. The commands are ${joined(COMMANDS)}.`);
    const command = commandOf(name);
    if (!command) throw new Usage(`Unknown command ${name}. The commands are ${joined(COMMANDS)}.`);
    return await command(rest);
  } catch (error) {
    if (error instanceof Usage) {
      err(`sous2: ${error.message}`);
      return 2;
    }
    if (error instanceof SousError && error.status === 404 && error.message.startsWith("There is no run ")) {
      err(`sous2: ${error.message} sous2 status lists the runs.`);
      return 2;
    }
    err(`sous2: ${error instanceof Error ? error.message : String(error)}`);
    return error instanceof SousError && error.status === 400 ? 2 : 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
