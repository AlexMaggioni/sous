// Work items (triggers design 5). ~/.sous/triggers/items.json keeps, for each trigger's key, each
// item a run was made for, with the runs it started. A delivery whose item has a run of the same
// trigger that has not ended is busy. A run has ended when the API gives its status as done,
// failed or stopped, or no longer knows it (404). A status the API cannot give leaves the item
// busy, since two runs on one item are worse than a delivery that waits for the next one. The
// store reads and writes the file; this file asks the API and decides.

import { type Client, SousError } from "@sous-run/sdk";
import type { Stop } from "./pipeline.js";
import type { Store } from "./store.js";

/** A run a trigger started for an item, with the ISO time the run request answered. */
export interface ItemRun {
  run: string;
  at: string;
}

/** Each trigger's items by its key, each with its runs, oldest first. */
export type Items = Record<string, Record<string, ItemRun[]>>;

/** The statuses of a run that has ended. */
const ENDED = new Set(["done", "failed", "stopped"]);
/** How long an item whose runs all ended is kept after its latest run started (choice 42). */
const KEPT_FOR = 30 * 24 * 60 * 60_000;
/** How many runs a look at the items reads at once. */
const READS_AT_ONCE = 8;

/** What the API says of a run: ended, its status when it has not, or why it could not say. */
type Read = { ended: true } | { ended: false; status: string } | { ended: false; problem: string };

/** Asks the API for a run's status. A run it no longer knows has ended. */
async function read(client: Client, run: string): Promise<Read> {
  try {
    const { status } = await client.runs.get(run);
    return ENDED.has(status) ? { ended: true } : { ended: false, status };
  } catch (error) {
    if (error instanceof SousError && error.status === 404) return { ended: true };
    return { ended: false, problem: (error as Error).message };
  }
}

/**
 * Whether a delivery on `item` is busy: the newest run of the trigger `key` on the item that has
 * not ended, named in `why`. A delivery with no item is never busy. It writes nothing.
 */
export async function busy(client: Client, store: Store, key: string, item: string | undefined): Promise<Stop | undefined> {
  if (!item) return undefined;
  const runs = store.items()[key]?.[item] ?? [];
  const reads = await Promise.all(runs.map(({ run }) => read(client, run)));
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const { run } = runs[index]!;
    const got = reads[index]!;
    if ("status" in got) return { outcome: "busy", why: `Run ${run} on ${item} has not ended: it is ${got.status}.` };
    if ("problem" in got) return { outcome: "busy", why: `Run ${run} on ${item} may not have ended, since its status does not read: ${got.problem}` };
  }
  return undefined;
}

/** Adds a run the trigger `key` started to the item's runs, at once. */
export function addRun(store: Store, key: string, item: string, run: string, at: Date): void {
  store.changeItems((items) => {
    const ofTrigger = (items[key] ??= {});
    (ofTrigger[item] ??= []).push({ run, at: at.toISOString() });
  });
}

/**
 * Drops each item whose runs have all ended and whose latest run started more than 30 days before
 * `now`. The part's tick calls it once a day. It reads the runs of the old items from the API, 8 at
 * a time, then changes the file in one step, so a run added meanwhile keeps its item.
 */
export async function prune(client: Client, store: Store, now: Date): Promise<void> {
  const oldest = now.getTime() - KEPT_FOR;
  const old = (runs: ItemRun[]) => runs.every(({ at }) => Date.parse(at) < oldest);
  const asked = new Set<string>();
  for (const ofTrigger of Object.values(store.items())) {
    for (const runs of Object.values(ofTrigger)) if (old(runs)) for (const { run } of runs) asked.add(run);
  }
  if (!asked.size) return;
  const ended = new Set<string>();
  const list = [...asked];
  for (let start = 0; start < list.length; start += READS_AT_ONCE) {
    await Promise.all(
      list.slice(start, start + READS_AT_ONCE).map(async (run) => {
        if ((await read(client, run)).ended) ended.add(run);
      }),
    );
  }
  store.changeItems((items) => {
    for (const [key, ofTrigger] of Object.entries(items)) {
      for (const [item, runs] of Object.entries(ofTrigger)) if (old(runs) && runs.every(({ run }) => ended.has(run))) delete ofTrigger[item];
      if (!Object.keys(ofTrigger).length) delete items[key];
    }
  });
}
