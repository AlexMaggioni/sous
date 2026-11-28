// The world the fake source in test/fixtures/sources/world.mjs reads. A test changes it with
// touch() and set(), and the next call to the source sees the change.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The fake source's file. */
export const WORLD_SOURCE = join(import.meta.dirname, "..", "fixtures", "sources", "world.mjs");

export interface WorldItem {
  id: number;
  /** The clock of its last change. */
  at: number;
  /** The clock when it was made. */
  created: number;
  open?: boolean;
  labels?: string[];
  author?: string;
  trust?: string;
  title?: string;
  body?: string;
  branch?: string;
  /** The outside system has deleted it. A get answers that it is gone, with no event. */
  gone?: boolean;
}

export interface WorldState {
  clock: number;
  items: WorldItem[];
  fail?: string;
  gap?: string;
  next?: number;
  pageSize?: number;
  loudFirst?: boolean;
  badEvent?: boolean;
  sleepMs?: number;
  /** The source says it has more on every poll. */
  endless?: boolean;
  /** The source answers a failure that asks sous to wait this many seconds. */
  waitFor?: number;
  /** The source answers a later poll with a null cursor, as a wrong source might. */
  nullCursor?: boolean;
  /** Each get fails with this message, while polls still answer. */
  failGet?: string;
  /** Each call answers { error } with this text. */
  answerError?: string;
}

export interface World {
  file: string;
  /** A watch for the fake source, with the world file in it. */
  watch(extra?: Record<string, unknown>): Record<string, unknown>;
  state(): WorldState;
  set(change: (state: WorldState) => void): void;
  /** Make or change an item at the next tick of the clock. */
  touch(id: number, fields?: Partial<WorldItem>): WorldItem;
  /** The verbs the source was called with, in order. */
  calls(): string[];
}

export function world(dir: string, initial: Partial<WorldState> = {}): World {
  const file = join(dir, "world.json");
  const state: WorldState = { clock: 0, items: [], ...initial };
  const save = () => writeFileSync(file, JSON.stringify(state));
  save();
  return {
    file,
    watch: (extra = {}) => ({ file, ...extra }),
    state: () => state,
    set(change) {
      change(state);
      save();
    },
    touch(id, fields = {}) {
      state.clock++;
      let item = state.items.find((candidate) => candidate.id === id);
      if (!item) {
        item = { id, at: state.clock, created: state.clock };
        state.items.push(item);
      }
      Object.assign(item, fields, { at: state.clock });
      save();
      return item;
    },
    calls: () => (existsSync(`${file}.calls`) ? readFileSync(`${file}.calls`, "utf8").split("\n").filter(Boolean) : []),
  };
}
