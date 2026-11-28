// What one event leads to, whether a claim may start now, and when a trigger polls next. These
// rules decide from what they are given, and read no file.

import { parseDurationSeconds } from "../../duration.js";
import type { From, OnEntry } from "../../workflows/meta.js";
import { writeName, type CheckedEvent, type Trust } from "./event.js";

/** Whether the item's author passes the trigger's `from`. Default "members": the person and members. */
function passesFrom(from: From | undefined, actor: CheckedEvent["actor"]): boolean {
  const words = Array.isArray(from) ? from : [from ?? "members"];
  return words.some((word) => {
    if (word === "anyone") return true;
    if (word === "me") return actor.trust === "self";
    if (word === "members") return actor.trust === "self" || actor.trust === "member";
    if (TRUST_WORDS.has(word as Trust)) return actor.trust === word;
    // The event holds the author's name as writeName writes it, so a `from` name is written the
    // same way, whole. Two names never write the same, and a cut name matches none. Logins and
    // names compare with no regard to the case of A to Z, as GitHub and Linear treat them.
    return actor.name !== undefined && actor.name.toLowerCase() === writeName(word).toLowerCase();
  });
}

const TRUST_WORDS = new Set<Trust>(["self", "member", "outside", "bot", "unknown"]);

/** What an event leads to. */
export type EventDecision =
  /** The claim's own event, seen again after a crash. Nothing to do. */
  | { what: "own" }
  /** A later event on a claimed item. It starts nothing. */
  | { what: "follow-up" }
  /** A new claim for the item. */
  | { what: "claim" }
  /** No claim: the kind does not start a run, or the author does not pass. */
  | { what: "ignored"; why: string };

/**
 * An event with a claim for its key is the claim's own or a follow-up. Without one, it makes a
 * claim when its kind starts a run and its author passes `from`.
 */
export function decideEvent(event: CheckedEvent, claim: { event?: { id?: unknown } } | undefined, entry: Pick<OnEntry, "from">, starts: string[]): EventDecision {
  if (claim) return claim.event?.id === event.id ? { what: "own" } : { what: "follow-up" };
  if (!starts.includes(event.kind)) return { what: "ignored", why: `the kind ${event.kind} starts no run. The trigger starts on ${starts.join(", ")}` };
  if (!passesFrom(entry.from, event.actor)) {
    const who = event.actor.name ? `${event.actor.name} (${event.actor.trust})` : `an author with trust ${event.actor.trust}`;
    return { what: "ignored", why: `${who} does not pass from: ${JSON.stringify(entry.from ?? "members")}` };
  }
  return { what: "claim" };
}

/** The kinds that start a run: the entry's events, or the ones the source names. */
export function startKinds(entry: Pick<OnEntry, "events">, sourceStarts: string[]): string[] {
  return entry.events ?? sourceStarts;
}

/** What a trigger's claims count now, for its limits. */
export interface TriggerLoad {
  /** Runs of this trigger that started and have not finished, counting those that wait for the person. */
  active: number;
  /** Starts in the last 24 hours. */
  lastDay: number;
}

/**
 * Why a claim of the trigger waits now, or undefined when it may start. A trigger that a burst or
 * a gap held keeps every claim until the person releases it.
 */
export function holdFor(trigger: { held?: string }, entry: Pick<OnEntry, "maxActive" | "perDay">, load: TriggerLoad): string | undefined {
  if (trigger.held) return trigger.held;
  if (entry.maxActive !== undefined && load.active >= entry.maxActive) return `maxActive: ${load.active} of ${entry.maxActive} runs have not finished`;
  if (entry.perDay !== undefined && load.lastDay >= entry.perDay) return `perDay: ${load.lastDay} of ${entry.perDay} runs started in the last 24 hours`;
  return undefined;
}

/** Whether a poll made more new claims than the trigger's burst lets through. */
export function burstHit(entry: Pick<OnEntry, "burst">, newClaims: number): boolean {
  return entry.burst !== undefined && newClaims > entry.burst;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** The wait after a failed poll: 5 seconds, doubled each time, up to 15 minutes. */
export function backoffMs(failures: number): number {
  return Math.min(15 * MINUTE, 5 * SECOND * 2 ** Math.max(0, failures - 1));
}

/**
 * The wait after a good poll: the entry's `every` (default a minute), or longer when the source
 * asks for more. What the source asks is kept between 30 seconds and 15 minutes.
 */
export function nextPollMs(entry: Pick<OnEntry, "every">, sourceNext: unknown, defaultSeconds = 60): number {
  const every = Math.max(30, parseDurationSeconds(entry.every) ?? defaultSeconds) * SECOND;
  const asked = typeof sourceNext === "number" && Number.isFinite(sourceNext) ? Math.min(15 * 60, Math.max(30, sourceNext)) * SECOND : 0;
  return Math.max(every, asked);
}

/** How long a launch may take before the settle step looks again: a worker may be loading. */
export const LAUNCH_GRACE_MS = 30 * SECOND;

/** What the settle step does with a claim whose run record exists and has no engine state. */
export function launchStep(claim: { launchingAt?: string }, seen: { state: boolean; workerAlive: boolean }, now: Date): "started" | "wait" | "launch" {
  if (seen.state || seen.workerAlive) return "started";
  if (claim.launchingAt && now.getTime() - Date.parse(claim.launchingAt) < LAUNCH_GRACE_MS) return "wait";
  return "launch";
}
