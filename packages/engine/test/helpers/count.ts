// A count in <dir>/count, which the lock tests change under the lock <dir>/lock. Two changes that
// ran at once would lose one, so a count short of the changes made shows that they did.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The lock the tests take for the count of `dir`. */
export const lockOf = (dir: string): string => join(dir, "lock");

/** The count in <dir>/count, or 0 when there is none. */
export function readCount(dir: string): number {
  const file = join(dir, "count");
  return existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
}

/** Writes the count to <dir>/count. */
export function writeCount(dir: string, count: number): void {
  writeFileSync(join(dir, "count"), String(count));
}
