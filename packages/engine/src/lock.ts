// The lock that lets several processes change the same files, and the run id. A run's files are
// written by its worker and by the calls that tell, approve, stop and resume, so every change to
// them goes through locked().
//
// A lock is a file, such as <home>/runs/<id>/lock. It is there while a process changes the files it
// guards, and it holds that process's id, the time it took the lock and a count. The process writes
// it to <lock>.<pid>.tmp first.

import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A new run id: the time it started, then four hex digits, such as 20261203-211500-3f9a. */
export function newRunId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

/** True while a process with this id lives. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The longest a change holds a lock. A lock this old was left behind, also when a process
 * with its id lives: the process that took it may have died, and its id gone to another.
 */
const LOCK_MS = 10_000;
const pause = new Int32Array(new SharedArrayBuffer(4));
/** The locks this process holds, so a locked call inside another does not wait for itself. */
const holding = new Set<string>();
/** How many locks this process has made, so no two of its locks hold the same text. */
let made = 0;

/**
 * The text of a lock file, or undefined when there is none: a lock that was let go. Only a missing
 * lock (ENOENT) counts as let go, and a link to nothing reads as missing too. Any other read error
 * throws, such as ENOTDIR for a link to a path below a file, since a wait for that lock would never
 * end.
 */
function lockText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** True when the lock with this text was left behind: its process died, or it is LOCK_MS old. */
function leftBehind(text: string): boolean {
  const [pid, at] = text.split(" ").map(Number);
  return !(Date.now() - at! < LOCK_MS) || !(pid! > 0 && alive(pid!));
}

/**
 * Removes the lock at `lock` if it still holds `text`. It moves the lock aside and reads what it
 * moved, so a lock that another process took since goes back.
 */
function removeLeftBehind(lock: string, text: string): void {
  const aside = `${lock}.${process.pid}.aside`;
  try {
    renameSync(lock, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    // If a third process takes the lock in the microseconds between the move and this link, the
    // link fails and both processes hold the lock. That needs a lock left behind and three
    // processes at it at once.
    if (lockText(aside) !== text) linkSync(aside, lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(aside, { force: true });
  }
}

/** Runs `change` while this process holds the lock at `lock`, such as a state file's of the home. It makes the lock's folder when it is missing. */
export function lockFile<T>(lock: string, label: string, change: () => T): T {
  if (!holding.has(lock)) mkdirSync(dirname(lock), { recursive: true });
  return locked(lock, label, change);
}

/**
 * Runs `change` while this process holds the lock at `lock`, and gives what it gives. A call inside
 * another call of the same process on the same lock runs at once. `label` names what the lock
 * guards in the error of a lock that stays taken, such as "run 20261203-211500-3f9a". It makes no
 * folder, so a change under a lock whose folder is gone, such as a discarded run's, throws.
 *
 * The lock is a file that holds the process id, the time the lock was taken and a count. The
 * process writes it whole to a file of its own and links that to the lock's name, so a lock is never
 * there without its text. A lock whose process died, or that is LOCK_MS old, is removed, and only
 * while it holds the text that showed it was left behind. A process lets go of the lock only while
 * it holds its own text.
 */
export function locked<T>(lock: string, label: string, change: () => T): T {
  if (holding.has(lock)) return change();
  // Twice LOCK_MS, so a waiter removes a lock left behind before it gives up.
  const end = Date.now() + 2 * LOCK_MS;
  const mine = `${lock}.${process.pid}.tmp`;
  let text = "";
  try {
    for (;;) {
      text = `${process.pid} ${Date.now()} ${++made}`;
      writeFileSync(mine, text);
      try {
        linkSync(mine, lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const held = lockText(lock);
      if (held === undefined) continue;
      if (leftBehind(held)) removeLeftBehind(lock, held);
      else if (Date.now() > end) throw new Error(`The lock of ${label} stayed taken for ${(2 * LOCK_MS) / 1000} seconds, last by process ${Number.parseInt(held, 10)}: ${lock}`);
      else Atomics.wait(pause, 0, 0, 5);
    }
  } finally {
    rmSync(mine, { force: true });
  }
  holding.add(lock);
  try {
    return change();
  } finally {
    holding.delete(lock);
    // A change that took LOCK_MS may have lost the lock to another process, which keeps it.
    if (lockText(lock) === text) rmSync(lock, { force: true });
  }
}
