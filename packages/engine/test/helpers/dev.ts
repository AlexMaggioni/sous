// Runs the dev command from its source, as `node packages/engine/dist/dev.js` runs it from the
// build, so a test needs no build first. Each test gives it a home of its own.

import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEV = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/dev.ts");
const TSX = import.meta.resolve("tsx");

/** The words that start the dev command from its source, for a process the test starts itself. */
export const DEV_COMMAND = [process.execPath, "--import", TSX, DEV];

/** What a dev command printed, and its exit code. */
export interface Ran {
  code: number | null;
  out: string;
  err: string;
}

/** Runs `dev.js <args>` on the home `home`, in the folder `cwd` when one is given, and waits for it to end. */
export function dev(args: string[], options: { home: string; cwd?: string; env?: NodeJS.ProcessEnv }): Ran {
  const ran = spawnSync(process.execPath, ["--import", TSX, DEV, ...args], {
    cwd: options.cwd,
    env: { ...process.env, SOUS_HOME: options.home, ...options.env },
    encoding: "utf8",
    timeout: 30_000,
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}
