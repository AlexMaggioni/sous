// The tests of a run that sous discard deletes while a sous command reads it. The hook,
// discard-after-read.mjs, deletes the run's folder right after the command's Nth read of its
// record. eachRead runs the command for each N until the command reads the record fewer times.

import { cpSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runOf, type SousResult, type World } from "./world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const HOOK = new URL("./discard-after-read.mjs", import.meta.url).href;

/** The variables of a sous command whose run `run` sous discard deletes right after the command's nth read of its record. */
export const discardAfterRead = (run: string, n: number): Record<string, string> => ({ NODE_OPTIONS: `--import ${HOOK}`, SOUS_TEST_DISCARD_RUN: run, SOUS_TEST_DISCARD_AFTER_READ: String(n) });

/**
 * Runs the sous command with `run` deleted after the command's first read of its record, then its
 * second, and so on, until the run's folder is still there after the command. restore puts the
 * folders back before each try, and check judges each try's result.
 */
export async function eachRead(w: World, run: string, command: string[], restore: () => void, check: (ran: SousResult, n: number) => void): Promise<void> {
  for (let n = 1; ; n++) {
    restore();
    check(await w.sousWith({ env: discardAfterRead(run, n) }, ...command), n);
    if (existsSync(runOf(w, run).dir)) return;
  }
}

/**
 * Keeps a copy of each run's folder as it is now, in the world's folder, and gives the restore that
 * puts each folder back as it was kept. The restore copies the kept folder beside the run's, deletes
 * the run's folder and renames the copy into its place. A worker that reads the run meanwhile, such
 * as a starter's worker that looks at its helpers, finds the run whole or gone, never a record that
 * is half written.
 */
export function keepRuns(w: World, runs: string[]): () => void {
  const kept = (run: string) => join(w.dir, `kept-${run}`);
  for (const run of runs) cpSync(runOf(w, run).dir, kept(run), { recursive: true });
  return () => {
    for (const run of runs) {
      const folder = runOf(w, run).dir;
      const staged = join(w.dir, `staged-${run}`);
      cpSync(kept(run), staged, { recursive: true });
      rmSync(folder, { recursive: true, force: true });
      renameSync(staged, folder);
    }
  };
}
