// The run a trigger asks for (triggers design 4.5), filled from a delivery. Pure.

import type { Delivery } from "@sous-run/connector";
import type { WorkflowStart } from "@sous-run/sdk";
import type { Trigger } from "./file.js";
import { fill } from "./template.js";

/** Where a trigger lives: its project's real path and the first 8 hex characters of its SHA-256. */
export interface Place {
  project: string;
  hash: string;
}

/**
 * The start of a run for `delivery`, and each path its templates named that the delivery lacks,
 * inputs first, then the branch. An empty branch is the remote's default branch, and an empty
 * item is no item (design choice 21). A trigger with `concurrency` sends its runs in the group
 * `trigger:<hash>#<name>`, whose name holds the `sous.trigger` tag, with that cap (design 4.5).
 */
export function runRequest({ project, hash, trigger, delivery }: Place & { trigger: Trigger; delivery: Delivery }): { request: WorkflowStart; empty: string[] } {
  const empty: string[] = [];
  const inputs: Record<string, string> = {};
  for (const [name, template] of Object.entries(trigger.inputs)) inputs[name] = fill(template, delivery, empty).text;
  const branch = trigger.branch === undefined ? "" : fill(trigger.branch, delivery, empty).text;
  const named = `${hash}#${trigger.name}`;
  const tags: Record<string, string> = { "sous.trigger": named };
  if (delivery.item) tags["sous.item"] = delivery.item;
  tags["sous.delivery"] = delivery.id;
  const request: WorkflowStart = {
    project,
    workflow: trigger.workflow ?? "",
    inputs,
    from: branch ? { remote: trigger.remote, branch } : { remote: trigger.remote },
    handsOff: true,
    files: [{ name: "event.json", text: JSON.stringify(delivery, null, 2), about: "The delivery that started this run." }],
    tags,
    title: delivery.title ? `${trigger.name}: ${delivery.title}` : trigger.name,
  };
  if (trigger.concurrency !== undefined) request.group = { name: `trigger:${named}`, cap: trigger.concurrency };
  return { request, empty };
}
