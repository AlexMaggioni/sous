// The triggers part's files under the home (triggers design 11): on.json, each trigger's state and
// saved deliveries, the work items, the runs the reports follow, and the delivery log. Each file
// but the log is written whole to a temporary name and renamed, so a crash never leaves half a
// file. The log only grows, one line per append, a reader skips a line a crash cut short, and the
// next line starts on a line of its own. Every call is synchronous, so a read and the write after
// it never interleave with another. A trigger's state stays in memory, with its file as the store
// behind it, so the tick reads a state file only when something else changed it.

import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Delivery } from "@sous-run/connector";
import type { TriggerLogLine } from "@sous-run/sdk";
import { homeFiles } from "./home.js";
import type { Items } from "./items.js";

/** A trigger turned on, on this machine. */
export interface OnEntry {
  /** The project folder, its real path. */
  project: string;
  trigger: string;
  /** When it was turned on, as an ISO time. */
  at: string;
}

/** A trigger's state. */
export interface TriggerState {
  /** Each id the trigger saw, with the ISO time it saw it. */
  seen: Record<string, string>;
  /** The clock's last minute that fired, as an ISO time. */
  minute?: string;
  /** The problem the log last recorded for the trigger's file, or for its connector's folder. */
  problem?: string;
  /** The connector's cursor, from the last poll that ended well. */
  cursor?: string;
  /** What the cursor belongs to: a hash of the connector, its settings and when the trigger turned on. */
  cursorFor?: string;
  /** The polls that failed in a row since the last one that ended well. */
  failures?: number;
  /** When the trigger turned on, as an ISO time, for the failures: turned on again, it counts from none. */
  failuresFor?: string;
  /** Whether the part sent its notification for these failures. */
  notified?: boolean;
}

const SEEN_FOR = 30 * 24 * 60 * 60_000;
const SAVED = 50;

/** Writes `text` to `path` whole: to a temporary name, then renamed. */
function writeWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/** The text of a file, or undefined when it does not exist. */
function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Whether a file exists and its last byte is not a new line: a crash cut its last line short. */
function endsMidLine(path: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return false;
  }
  try {
    const size = statSync(path).size;
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    closeSync(fd);
  }
}

/** The JSON lines of a file, skipping a line that does not read. */
function readLines<T>(path: string): T[] {
  const lines: T[] = [];
  for (const line of (readText(path) ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      lines.push(JSON.parse(line) as T);
    } catch {
      // A line a crash cut short.
    }
  }
  return lines;
}

/** The store of the home folder `home`. */
export function openStore(home: string) {
  const files = homeFiles(home);
  let onCache: { stamp: string; entries: OnEntry[] } | undefined;
  /** Each trigger's state as last read or written, with the stamp of its file then. */
  const states = new Map<string, { stamp: string; state: TriggerState }>();
  /** A file's inode, modification time and size, so a change or a rename by another writer shows. */
  const stampOf = (path: string) => {
    try {
      const stat = statSync(path);
      return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    } catch {
      return "none";
    }
  };
  return {
    /** The triggers turned on. It reads on.json again only when the file changed. */
    on(): OnEntry[] {
      const stamp = stampOf(files.on);
      if (onCache?.stamp !== stamp) onCache = { stamp, entries: JSON.parse(readText(files.on) ?? "[]") as OnEntry[] };
      return onCache.entries;
    },
    setOn(entries: OnEntry[]): void {
      writeWhole(files.on, `${JSON.stringify(entries, null, 2)}\n`);
      onCache = { stamp: stampOf(files.on), entries };
    },
    /** A trigger's state, without the ids seen more than 30 days before `now`. */
    state(key: string, now: Date): TriggerState {
      const path = files.state(key);
      const stamp = stampOf(path);
      let cached = states.get(key);
      if (cached?.stamp !== stamp) {
        const text = readText(path);
        cached = { stamp, state: text ? (JSON.parse(text) as TriggerState) : { seen: {} } };
        states.set(key, cached);
      }
      const state = structuredClone(cached.state);
      const oldest = now.getTime() - SEEN_FOR;
      state.seen = Object.fromEntries(Object.entries(state.seen).filter(([, at]) => Date.parse(at) >= oldest));
      return state;
    },
    /** Changes a trigger's state, and writes it without the ids seen more than 30 days before `now`. */
    changeState(key: string, now: Date, change: (state: TriggerState) => void): void {
      const state = this.state(key, now);
      change(state);
      writeWhole(files.state(key), `${JSON.stringify(state, null, 2)}\n`);
      states.set(key, { stamp: stampOf(files.state(key)), state: structuredClone(state) });
    },
    /** The path of items.json, for a sentence that names it. */
    itemsPath: files.items,
    /** The work items of every trigger, read now. */
    items(): Items {
      return JSON.parse(readText(files.items) ?? "{}") as Items;
    },
    /** Changes the work items and writes them whole, with no wait between the read and the write. */
    changeItems(change: (items: Items) => void): void {
      const items = this.items();
      change(items);
      writeWhole(files.items, `${JSON.stringify(items, null, 2)}\n`);
    },
    saved(key: string): Delivery[] {
      return readLines<Delivery>(files.saved(key));
    },
    /** Keeps a delivery among the trigger's last 50, once, as the newest. */
    save(key: string, delivery: Delivery): void {
      const kept = [...this.saved(key).filter((one) => one.id !== delivery.id), delivery].slice(-SAVED);
      writeWhole(files.saved(key), kept.map((one) => `${JSON.stringify(one)}\n`).join(""));
    },
    /** The text of reports.json, or undefined when there is none. reports.ts reads it. */
    reports(): string | undefined {
      return readText(files.reports);
    },
    /** Renames reports.json to reports.json.damaged, over an older one. */
    setReportsAside(): void {
      renameSync(files.reports, `${files.reports}.damaged`);
    },
    /** Writes reports.json whole. */
    setReports(text: string): void {
      writeWhole(files.reports, text);
    },
    log(line: TriggerLogLine): void {
      mkdirSync(files.dir, { recursive: true });
      appendFileSync(files.log, `${endsMidLine(files.log) ? "\n" : ""}${JSON.stringify(line)}\n`);
    },
    lines(): TriggerLogLine[] {
      return readLines<TriggerLogLine>(files.log);
    },
  };
}

/** The store of a home folder. */
export type Store = ReturnType<typeof openStore>;
