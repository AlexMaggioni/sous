// The dev command's `serve [--port N] [--page <folder>] [--no-open]`: the server of server.ts in the
// terminal, until Ctrl-C or SIGTERM. It never opens the page, so it takes --no-open and ignores it:
// the SDK's connect starts a server with `serve --no-open`, and until the CLI's `sous serve` exists
// a test or a person points it at this command. dev.ts joins this table with the others.

import { Usage } from "../errors.js";
import { serve as startServer } from "../server.js";
import type { Command } from "./command.js";

/** Runs the server until it stops. */
const serve: Command = async (args) => {
  const options: { port?: number; page?: string } = {};
  for (let i = 0; i < args.length; i += 2) {
    const [name, value] = [args[i], args[i + 1]];
    if (name === "--no-open") {
      i -= 1;
      continue;
    }
    if (value === undefined) throw new Usage(`${name} needs a value.`);
    if (name === "--port") {
      if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Usage("--port takes a number from 0 to 65535.");
      options.port = Number(value);
    } else if (name === "--page") options.page = value;
    else throw new Usage(`serve takes --port, --page and --no-open, not ${name}.`);
  }
  const served = await startServer(options);
  process.stdout.write(`Serving the API at ${served.url}\nCtrl-C stops it.\n`);
  await served.closed;
  return 0;
};

export const server: Record<string, Command> = { serve };
