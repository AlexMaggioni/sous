// The dev command, `node packages/engine/dist/dev.js <command> [args]`. A person runs the engine
// through it until the server and the CLI exist, and slice 3 deletes it (design 14). It finds the
// command in the tables of dev/files.ts and dev/runs.ts and runs it. A wrong call prints
// "sous: <message>" and exits 2, and any other error exits 1.
//
// It is also the importer in the source of what the engine exports before the server and the CLI
// call it. The architecture test fails on an exported value that nothing in the source imports
// (design 13), so a module that a ticket adds is imported through the tables, by the commands that
// call it, and the tables import the carried names that no command calls yet.

import type { Command } from "./dev/command.js";
import { files } from "./dev/files.js";
import { runs } from "./dev/runs.js";
import { server } from "./dev/server.js";
import { joined, Usage } from "./errors.js";
import { pinHome } from "./home.js";

const COMMANDS: Record<string, Command> = { ...files, ...runs, ...server };

/** Runs the command that `args` names, and gives its exit code. */
async function main(args: string[]): Promise<number> {
  const [name, ...rest] = args;
  const names = `The commands are ${joined(Object.keys(COMMANDS).sort())}.`;
  try {
    if (name === undefined) throw new Usage(`Name a command. ${names}`);
    if (!Object.hasOwn(COMMANDS, name)) throw new Usage(`Unknown command ${name}. ${names}`);
    return await COMMANDS[name]!(rest);
  } catch (error) {
    process.stderr.write(`sous: ${error instanceof Error ? error.message : String(error)}\n`);
    return error instanceof Usage ? 2 : 1;
  }
}

pinHome();
process.exitCode = await main(process.argv.slice(2));
