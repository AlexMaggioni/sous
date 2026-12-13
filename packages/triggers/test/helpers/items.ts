// What the work items' tests share: a trigger file whose triggers take an item from the body, the
// part with them on, a hook call with an id and an item, and items.json as JSON.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { triggersPart } from "../../src/index.js";
import { setup, type Setup } from "./part.js";

export const BEARER = "bearer-items-5c1e";
export const DAY = 24 * 60 * 60_000;
export const AT = new Date("2027-01-04T10:00:30.000Z");

/** tracked and other take the same item from the body. capped has a cap of its own. */
export const FILE = `triggers:
  tracked:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.id }}"
      item: "{{ raw.item }}"
    workflow: implement-ticket
  other:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.id }}"
      item: "{{ raw.item }}"
    workflow: implement-ticket
  capped:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.id }}"
    workflow: implement-ticket
    concurrency: 2
`;

/** Runs the body on a fresh setup of the part `make` gives, with every trigger of FILE on, then closes it. */
export async function within(make: typeof triggersPart, body: (s: Setup) => Promise<void>): Promise<void> {
  const s = await setup(make, FILE, AT);
  try {
    await s.secrets(`HOOK_BEARER=${BEARER}\n`);
    await s.call("POST", ["on"], { body: { project: s.project, all: true } });
    await body(s);
  } finally {
    await s.close();
  }
}

/** Sends a delivery to a trigger's hook, with the id and the item given, and gives the hook's answer. */
export async function send(s: Setup, id: string, item?: string, trigger = "tracked"): Promise<{ outcome: string; run?: string }> {
  const answer = await s.hook([s.hash, trigger], { headers: { authorization: `Bearer ${BEARER}` }, body: JSON.stringify(item === undefined ? { id } : { id, item }) });
  assert.equal(answer.status, 202);
  return answer.json as { outcome: string; run?: string };
}

/** The last line of the delivery log. */
export async function lastLine(s: Setup): Promise<Record<string, unknown>> {
  return (await s.log()).at(-1)!;
}

/** The path of items.json in the setup's home. */
export const itemsPath = (s: Setup) => join(s.home, "triggers", "items.json");

/** items.json as JSON, or undefined when it does not exist. */
export async function items(s: Setup): Promise<Record<string, Record<string, Array<{ run: string; at: string }>>> | undefined> {
  const text = await readFile(itemsPath(s), "utf8").catch(() => undefined);
  return text === undefined ? undefined : JSON.parse(text);
}

/** The key of a trigger of the setup's project. */
export const keyOf = (s: Setup, trigger = "tracked") => `${s.hash}-${trigger}`;
