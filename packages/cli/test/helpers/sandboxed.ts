// A sandboxed step's shell, for the tests of the requests folder. The home's folders sous writes
// are made read-only around each command a step sends, as the sandbox makes them. They open again
// when a worker runs the command, since the test, the worker and the command share one user.

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { HomePaths } from "@sous-run/engine";
import type { MainOptions } from "../../src/cli.js";
import { sous } from "../sous.js";

/** The env of a sandboxed step's shell, with calls traced, so a traced call would show. */
export const sandboxed = (token: string): NodeJS.ProcessEnv => ({ SOUS_SANDBOXED: "1", SOUS_SESSION_TOKEN: token, SOUS_TRACE_CALLS: "1" });

/** The home and every folder in it that the sandbox keeps a step's program from writing. */
export const keptOut = (paths: HomePaths) => [
  paths.home,
  paths.records,
  paths.inbox,
  paths.slots,
  paths.queue,
  paths.logs,
  paths.runs,
  join(paths.home, "items"),
  join(paths.home, "triggers"),
  paths.approved,
  paths.workflows,
  paths.trash,
  join(paths.home, "sources"),
];

/** Make each kept-out folder read-only, the ones sous has not made yet too, so a write into any of
 *  them fails. */
export function shut(paths: HomePaths): void {
  for (const dir of keptOut(paths)) mkdirSync(dir, { recursive: true });
  for (const dir of keptOut(paths)) chmodSync(dir, 0o555);
}

export const reopen = (paths: HomePaths) => keptOut(paths).forEach((dir) => chmodSync(dir, 0o755));

/** Run one sous command as the step's shell does, with the kept-out folders read-only until a
 *  worker runs it. */
export async function fromStep(paths: HomePaths, argv: string[], env: NodeJS.ProcessEnv, extra: Omit<MainOptions, "env"> = {}) {
  shut(paths);
  try {
    return await sous(paths, argv, { env, ...extra });
  } finally {
    reopen(paths);
  }
}
