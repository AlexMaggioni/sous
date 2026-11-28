// The claim: one file per item key, made once and never deleted, renamed or replaced. Its run id
// is in the file before the file exists, so a key leads to one run, whatever starts it.

import { readFileSync } from "node:fs";
import { publishJsonFile, writeJsonFileDurably, type DurableIo } from "../../json-file.js";
import type { HomePaths } from "../home.js";
import { claimFileOf, claimFiles, folderFor, keyHash, withClaimLock } from "./store.js";

/** Who made a claim. */
export type ClaimBy =
  /** onHash is the trigger's on entry when the event matched. A claim whose trigger has another
   *  entry by its start is skipped, so a turn-on with new terms starts nothing the old ones let in. */
  | { kind: "trigger"; trigger: string; workflow: string; projectDir: string; onHash?: string }
  | { kind: "person" }
  | { kind: "run"; runId: string };

export type ClaimState = "claimed" | "started" | "skipped";

export interface Claim {
  key: string;
  url?: string;
  claimedAt: string;
  by: ClaimBy;
  /** The one run a trigger starts for this item. */
  runId: string;
  /** The checked event, as args.event holds it. */
  event?: Record<string, unknown>;
  state: ClaimState;
  /** Runs a person started by hand for this item after the first, oldest first. removedAt is when
   *  sous removed the run's record, so the run still counts as the newest on the item. */
  again: Array<{ runId: string; at: string; removedAt?: string }>;
  /** Why the claim waits, while it does. */
  held?: string;
  /** When it first waited. A claim that waited is checked with the source's get before it starts. */
  heldAt?: string;
  /** When the source's get last said the item still matches. One get a poll interval is enough. */
  checkedAt?: string;
  /** How many of the source's gets in a row failed, and the time before which none is tried
   *  again. The wait grows as a failed poll's does, so a get that keeps failing does not run on
   *  every tick. */
  getFailures?: number;
  getRetryAt?: string;
  /** When the settle step launched its run, written before the launch. */
  launchingAt?: string;
  startedAt?: string;
  /** When sous stop signalled the live worker of its started run. A run the person stopped never
   *  launches again, even when its worker died before its first state. */
  stoppedAt?: string;
  /** The worker pid that stop signalled. While the run's record still names that pid and the worker
   *  is gone, the stop is not saved yet, and the service saves it instead of resuming the run. */
  stoppedPid?: number;
  /** Why it was skipped. */
  why?: string;
  /** The reasons the person was told of, so each one is told once. */
  told?: string[];
  /** The file does not parse. Set on reading, never written. */
  broken?: true;
}

/**
 * Make the claim of a key. True when this call made it. False when the key has a claim already,
 * whoever made it and whenever. The whole file appears at once, and only one caller wins.
 */
export function createClaim(paths: HomePaths, claim: Claim, io?: DurableIo): boolean {
  return publishJsonFile(folderFor(claimFileOf(paths, keyHash(claim.key))), claim, io);
}

/** The claim of a key, or undefined when it has none. */
export function readClaim(paths: HomePaths, key: string): Claim | undefined {
  return readClaimFile(claimFileOf(paths, keyHash(key)), key);
}

/** The claim in a file named by a key's hash. */
export function readClaimByHash(paths: HomePaths, hash: string): Claim | undefined {
  return readClaimFile(claimFileOf(paths, hash));
}

/**
 * Change a claim in place, under the claim's lock, so a change in another process at the same
 * moment is not lost. The key and the run id never change, and a claim that exists stays. A change
 * that gives back the claim it got writes nothing. The new text reaches the disk before the return.
 */
export function updateClaim(paths: HomePaths, key: string, change: (claim: Claim) => Claim, io?: DurableIo): Claim {
  const file = claimFileOf(paths, keyHash(key));
  return withClaimLock(paths, keyHash(key), () => {
    const current = readClaimFile(file, key);
    if (!current) throw new Error(`no claim for ${key}`);
    if (current.broken) throw new Error(`the claim file of ${key} does not parse, and sous leaves it as it is`);
    const next = change(current);
    if (next === current) return current;
    if (next.key !== current.key || next.runId !== current.runId) throw new Error(`a claim keeps its key and run id: ${key}`);
    writeJsonFileDurably(file, next, undefined, io);
    return next;
  });
}

/** Run `work` under the lock of a key's claim. A round holds it while it writes the claim's run,
 *  so the person's start by hand sees the claim before or after, never in between. */
export function withClaim<T>(paths: HomePaths, key: string, work: () => T): T {
  return withClaimLock(paths, keyHash(key), work);
}

/** Every claim, oldest first. */
export function listClaims(paths: HomePaths): Claim[] {
  return claimFiles(paths)
    .map((file) => readClaimFile(file))
    .filter((claim): claim is Claim => claim !== undefined)
    .sort((a, b) => a.claimedAt.localeCompare(b.claimedAt));
}

/** Whether a run is the claim's own run or one the person started again for it. */
export function claimHasRun(claim: Claim, runId: string): boolean {
  return claim.runId === runId || claim.again.some((entry) => entry.runId === runId);
}

// A file that does not parse is a claim all the same, since its name exists. Only a person's edit
// makes one. It reads as a skipped claim with no run, so the key stays taken and nothing starts.
function readClaimFile(file: string, key = ""): Claim | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const value = JSON.parse(text) as Claim;
    return { ...value, again: Array.isArray(value.again) ? value.again : [] };
  } catch {
    return { key, claimedAt: "", by: { kind: "person" }, runId: "", state: "skipped", again: [], why: `the claim file ${file} does not parse`, broken: true };
  }
}
