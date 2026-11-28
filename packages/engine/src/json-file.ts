/**
 * Read and write the JSON files under the sous home. A write never lets a reader see half of a
 * file. The value goes to a temporary file next to the target, then a rename replaces the target.
 * The temporary name carries the process id, so two processes writing the same file never share
 * one. A JSON lines file only grows, a line at a time, and its reader skips a torn last line.
 *
 * A rename alone can still be lost to a power cut: the system may not have put the file, or the
 * rename, on the disk yet. writeJsonFileDurably waits for both, for a file whose loss would make
 * sous do a thing twice. publishJsonFile makes a file that must not exist yet, such as a claim: the
 * whole file appears at once through a link, and only one of several writers gets the name.
 */

import { appendFileSync, chmodSync, closeSync, existsSync, fchmodSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A JSON file's value, or undefined when the file is missing or does not parse. */
export function readJsonFile<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/**
 * A JSON file that a person may edit, such as the config or the accounts. A missing file gives
 * `fallback`. A file that does not parse throws with its path, so a mistake in it stops sous
 * instead of passing for an empty file.
 */
export function readStrictJsonFile<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
}

/** Write `value` as indented JSON with a final newline. `mode` sets the file's permissions. */
export function writeJsonFile(file: string, value: unknown, mode?: number): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, mode === undefined ? undefined : { mode });
  // writeFileSync applies the mode only when it creates the file, and the umask can narrow it.
  if (mode !== undefined) chmodSync(temp, mode);
  renameSync(temp, file);
}

/**
 * The file calls of the durable writes. A test passes its own to count the fsyncs, or to stop the
 * write at one of them as a power cut would.
 */
export interface DurableIo {
  fsync(fd: number): void;
  rename(from: string, to: string): void;
  link(from: string, to: string): void;
}

const DISK: DurableIo = { fsync: fsyncSync, rename: renameSync, link: linkSync };

/**
 * writeJsonFile that a power cut cannot undo once it returns. The temporary file reaches the disk
 * before the rename, and the rename reaches the disk before the return. On macOS, Node's fsync is
 * a full flush (F_FULLFSYNC), which also empties the drive's own cache.
 */
export function writeJsonFileDurably(file: string, value: unknown, mode?: number, io: DurableIo = DISK): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeTemp(temp, value, mode, io);
  io.rename(temp, file);
  syncFolder(dirname(file), io);
}

/**
 * Make `file` with `value`, only when no file has the name. It returns false, and changes nothing,
 * when the name exists. The value goes to a temporary file that reaches the disk first, then a link
 * gives it the name. The kernel lets one link win, so of several writers at once one gets true,
 * and no reader ever sees half of the file. The new name is on the disk before the return.
 */
export function publishJsonFile(file: string, value: unknown, io: DurableIo = DISK): boolean {
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  writeTemp(temp, value, undefined, io);
  try {
    io.link(temp, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    // The final name keeps the file, and a false leaves nothing behind.
    removeQuietly(temp);
  }
  syncFolder(dirname(file), io);
  return true;
}

function writeTemp(temp: string, value: unknown, mode: number | undefined, io: DurableIo): void {
  const fd = openSync(temp, "w", mode);
  try {
    writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    if (mode !== undefined) fchmodSync(fd, mode);
    io.fsync(fd);
  } finally {
    closeSync(fd);
  }
}

function removeQuietly(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // already gone
  }
}

/** Put a folder's entries on the disk, so a rename in it outlasts a power cut. Windows cannot open
 *  a folder this way. A file system that cannot sync a folder leaves the rename to the system. */
function syncFolder(folder: string, io: DurableIo): void {
  if (process.platform === "win32") return;
  let fd: number | undefined;
  try {
    fd = openSync(folder, "r");
    io.fsync(fd);
  } catch {
    // Some file systems refuse to sync a folder. The file itself is on the disk.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Make a folder and the folders above it that are missing, and put each new name on the disk, so
 * a file written into it durably outlasts a power cut with its folder.
 */
export function makeFolderDurably(folder: string, io: DurableIo = DISK): void {
  const first = mkdirSync(folder, { recursive: true });
  if (first === undefined) return;
  for (let made = folder; ; made = dirname(made)) {
    syncFolder(dirname(made), io);
    if (made === first || dirname(made) === made) break;
  }
}

/** writeJsonFile, making the file's folder first when it is missing. */
export function writeJsonFileInDir(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeJsonFile(file, value);
}

/** Append `value` to a JSON lines file as one line. The file is made when missing. */
export function appendJsonLine(file: string, value: unknown): void {
  appendFileSync(file, `${JSON.stringify(value)}\n`);
}

/** appendJsonLine that a power cut cannot undo once it returns: the line and, for a new file, its
 *  name in the folder reach the disk first. */
export function appendJsonLineDurably(file: string, value: unknown, io: DurableIo = DISK): void {
  const fd = openSync(file, "a");
  try {
    writeFileSync(fd, `${JSON.stringify(value)}\n`);
    io.fsync(fd);
  } finally {
    closeSync(fd);
  }
  syncFolder(dirname(file), io);
}

/** The values of a JSON lines file, in order. A missing file gives none. A line that does not
 *  parse is skipped, such as the torn last line a crash in the middle of a write leaves. */
export function readJsonLines<T>(file: string): T[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const values: T[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      values.push(JSON.parse(line) as T);
    } catch {
      // a torn line
    }
  }
  return values;
}
