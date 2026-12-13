// The clock source (triggers design 4.2): one delivery per matching minute, with the id
// <trigger>@<minute in ISO>, the kind tick and no item. Pure.

import type { Delivery } from "@sous-run/connector";
import { type Cron, latest } from "./cron.js";

/**
 * The minute a clock trigger fires at `now`, or undefined. It is the latest matching minute after
 * the trigger was turned on and after the minute it last fired, so after a gap only the latest
 * missed minute fires, once, and a minute before the trigger was turned on never does.
 */
export function dueMinute(cron: Cron, on: string, last: string | undefined, now: Date): Date | undefined {
  const after = Math.max(Date.parse(on), last === undefined ? -Infinity : Date.parse(last));
  return latest(cron, new Date(after), now);
}

/** The start of the minute of `at`. */
export function minuteOf(at: Date): Date {
  return new Date(Math.floor(at.getTime() / 60_000) * 60_000);
}

/** The clock's delivery for a trigger's minute. */
export function tickOf(name: string, minute: Date): Delivery {
  const at = minute.toISOString();
  return { id: `${name}@${at}`, source: "clock", kind: "tick", at, raw: null };
}
