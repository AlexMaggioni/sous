// The files of the triggers and of the items they claim, under the home:
//
//   items/<xx>/<sha256 of the key>.json   one claim per key, forever
//   triggers/triggers.json                the triggers that are on
//   triggers/cursors/<trigger>.json       each trigger's cursor and poll times
//   triggers/open/<hash>.json             a marker per claim that still needs a start
//   triggers/requests/<trigger>.json      an agent's request to turn a trigger on
//   triggers/log.jsonl                    one line per decision, for people
//   triggers/lock                         who polls and settles now
//
// sous decides from the claims alone. The log is for people, and a lost line loses nothing.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendJsonLine, readJsonFile, readJsonLines, writeJsonFile, writeJsonFileDurably, type DurableIo } from "../../json-file.js";
import { bootId, processAlive } from "../../process-alive.js";
import { redactText, truncateUtf8 } from "../../redact.js";
import type { HomePaths } from "../home.js";

const itemsDir = (paths: HomePaths) => join(paths.home, "items");
const triggersDir = (paths: HomePaths) => join(paths.home, "triggers");

/** The sha256 of an item's key, in hex. A claim's file and its marker are named by it. */
export function keyHash(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** The claim file of a key's hash: items/<first two hex>/<hash>.json. */
export function claimFileOf(paths: HomePaths, hash: string): string {
  return join(itemsDir(paths), hash.slice(0, 2), `${hash}.json`);
}

/** Every claim file. A temporary file a crash left behind is not one. */
export function claimFiles(paths: HomePaths): string[] {
  const out: string[] = [];
  const root = itemsDir(paths);
  if (!existsSync(root)) return out;
  for (const folder of readdirSync(root)) {
    if (!/^[0-9a-f]{2}$/.test(folder)) continue;
    for (const name of readdirSync(join(root, folder))) if (/^[0-9a-f]{64}\.json$/.test(name)) out.push(join(root, folder, name));
  }
  return out;
}

/** Make the folder a file goes in. */
export function folderFor(file: string): string {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  return file;
}

/** triggers/triggers.json: the triggers that are on. */
export function triggersFile(paths: HomePaths): string {
  return join(triggersDir(paths), "triggers.json");
}

/** triggers/cursors/<trigger>.json. */
function cursorFile(paths: HomePaths, trigger: string): string {
  return join(triggersDir(paths), "cursors", `${trigger}.json`);
}

/** What sous keeps for one trigger between polls. Only the source reads the cursor itself. */
export interface CursorFile {
  cursor: unknown;
  /** The last poll that answered. */
  lastGood?: string;
  /** The last poll tried. */
  lastPoll?: string;
  /** Polls that failed since the last good one. */
  failures: number;
  /** The next poll is due at this time. */
  nextAt?: string;
  /** Why the last poll failed. */
  error?: string;
}

export function readCursor(paths: HomePaths, trigger: string): CursorFile | undefined {
  return readJsonFile<CursorFile>(cursorFile(paths, trigger));
}

/** A cursor reaches the disk before the return, so a power cut leaves the old file or the new one. */
export function writeCursor(paths: HomePaths, trigger: string, value: CursorFile, io?: DurableIo): void {
  writeJsonFileDurably(folderFor(cursorFile(paths, trigger)), value, undefined, io);
}

/** A trigger's cursor goes when it is turned off, so a new turn-on starts from its own moment. */
export function removeCursor(paths: HomePaths, trigger: string): void {
  removeFile(cursorFile(paths, trigger));
}

// ── Markers ──────────────────────────────────────────────────────────────────────────────────────

const markerFile = (paths: HomePaths, hash: string) => join(triggersDir(paths), "open", `${hash}.json`);

/** Note that the claim of this key needs a start. It is on the disk before the claim is made, so
 *  no claim exists without one. */
export function addMarker(paths: HomePaths, key: string, at: string, io?: DurableIo): void {
  writeJsonFileDurably(folderFor(markerFile(paths, keyHash(key))), { key, at }, undefined, io);
}

export function removeMarker(paths: HomePaths, hash: string): void {
  removeFile(markerFile(paths, hash));
}

/** The keys whose claims may need a start, by their hash, each with the time its marker was made. */
export function markers(paths: HomePaths): Array<{ hash: string; key?: string; at?: string }> {
  const dir = join(triggersDir(paths), "open");
  if (!existsSync(dir)) return [];
  const out: Array<{ hash: string; key?: string; at?: string }> = [];
  for (const name of readdirSync(dir)) {
    const match = /^([0-9a-f]{64})\.json$/.exec(name);
    if (!match) continue;
    const value = readJsonFile<{ key?: string; at?: string }>(join(dir, name));
    out.push({ hash: match[1]!, ...(value?.key ? { key: value.key } : {}), ...(value?.at ? { at: value.at } : {}) });
  }
  return out;
}

// ── Requests ─────────────────────────────────────────────────────────────────────────────────────

/** The folder of an agent's requests to turn a trigger on, one file per trigger. */
export const requestsDir = (paths: HomePaths) => join(triggersDir(paths), "requests");

function requestFile(paths: HomePaths, trigger: string): string {
  return join(requestsDir(paths), `${trigger}.json`);
}

export function writeRequest(paths: HomePaths, trigger: string, value: unknown): void {
  writeJsonFile(folderFor(requestFile(paths, trigger)), value);
}

export function readRequests<T>(paths: HomePaths): T[] {
  const dir = requestsDir(paths);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJsonFile<T>(join(dir, name)))
    .filter((value): value is T => value !== undefined);
}

/** Remove a trigger's request. True when there was one. */
export function removeRequest(paths: HomePaths, trigger: string): boolean {
  return removeFile(requestFile(paths, trigger));
}

// ── The log ──────────────────────────────────────────────────────────────────────────────────────

/** One decision of a round, for people. */
export interface TriggerLogLine {
  at: string;
  decision: "polled" | "ignored" | "claimed" | "held" | "started" | "skipped" | "follow-up" | "failed" | "gap" | "stopped";
  trigger?: string;
  key?: string;
  kind?: string;
  runId?: string;
  url?: string;
  /** Why, in a few words. Credentials are hidden and the text is cut to 1,000 bytes. */
  why?: string;
}

const triggerLog = (paths: HomePaths) => join(triggersDir(paths), "log.jsonl");

export function appendTriggerLog(paths: HomePaths, line: TriggerLogLine): void {
  const why = line.why === undefined ? undefined : truncateUtf8(redactText(line.why).value, 1000);
  appendJsonLine(folderFor(triggerLog(paths)), { ...line, ...(why === undefined ? {} : { why }) });
}

export function readTriggerLog(paths: HomePaths): TriggerLogLine[] {
  return readJsonLines<TriggerLogLine>(triggerLog(paths));
}

// ── The lock ─────────────────────────────────────────────────────────────────────────────────────

const lockFile = (paths: HomePaths) => join(triggersDir(paths), "lock");

interface LockHolder {
  pid: number;
  boot?: string;
  token: string;
  since: string;
}

/**
 * Take triggers/lock with an exclusive create. Returns its token, or undefined when a live process
 * holds it. A lock whose process is gone, or from an earlier boot, is taken over. The claims do
 * not depend on the lock: it keeps two rounds from wasting calls.
 */
export function takeTriggerLock(paths: HomePaths): string | undefined {
  const file = folderFor(lockFile(paths));
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = `${process.pid}-${randomBytes(6).toString("hex")}`;
    const boot = bootId();
    const holder: LockHolder = { pid: process.pid, ...(boot ? { boot } : {}), token, since: new Date().toISOString() };
    try {
      writeFileSync(file, JSON.stringify(holder), { flag: "wx" });
      return token;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const existing = readJsonFile<LockHolder>(file);
    // A file being written reads empty for an instant. Its writer is alive.
    if (!existing) return undefined;
    if (processAlive(existing.pid, existing.boot)) return undefined;
    removeFile(file);
  }
  return undefined;
}

/** Give the lock back, when the token still holds it. */
export function releaseTriggerLock(paths: HomePaths, token: string): void {
  const file = lockFile(paths);
  if (readJsonFile<LockHolder>(file)?.token === token) removeFile(file);
}

/** The process that holds the lock now, if one does. */
export function triggerLockHolder(paths: HomePaths): number | undefined {
  const existing = readJsonFile<LockHolder>(lockFile(paths));
  return existing && processAlive(existing.pid, existing.boot) ? existing.pid : undefined;
}

function removeFile(file: string): boolean {
  try {
    unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}
