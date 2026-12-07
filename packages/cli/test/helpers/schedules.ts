// What the schedule tests share: a world whose sous runs in a zone of known local time, that local
// time, the hash of an on: block, the entries of the world's schedule-state.json, a schedule turned
// on with sous schedule on, and a round run with sous _round --at.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { world, type SousResult, type World } from "./world.js";

/** A zone with no daylight saving, nine hours ahead of UTC, so the local times are known. */
const TZ = "Asia/Tokyo";
const TOKYO_MS = 9 * 3_600_000;

export const NOTICE = "Nothing fires schedules now. Run sous serve, or sous service install to start it at each login.";

/** A world whose sous runs in Tokyo time. */
export function tokyo(t: { after(fn: () => void): void }): World {
  const w = world(t);
  w.env.TZ = TZ;
  return w;
}

/** A time in Tokyo as YYYY-MM-DD HH:MM. */
export function local(ms: number): string {
  const d = new Date(ms + TOKYO_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** The start of the next step of `stepMs` after `ms`, such as the next hour. In a zone of whole hours, it is also the next local one. */
export const nextStep = (ms: number, stepMs: number) => (Math.floor(ms / stepMs) + 1) * stepMs;

/** The SHA-256 hex of a value as JSON with its keys sorted at every level. */
export function hashOf(value: unknown): string {
  const sorted = (v: unknown): unknown =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, sorted((v as Record<string, unknown>)[key])]),
        )
      : v;
  return createHash("sha256").update(JSON.stringify(sorted(value))).digest("hex");
}

/** An entry of schedule-state.json. */
export interface Entry {
  project: string;
  workflow: string;
  on: boolean;
  hash: string;
  since: string;
  handled: string;
  lastRun?: string;
  skips?: Array<{ at: string; minute: string; reason: string }>;
}

export const stateFile = (w: World) => join(w.home, "schedule-state.json");
export const entries = (w: World) => (JSON.parse(readFileSync(stateFile(w), "utf8")) as { schedules: Entry[] }).schedules;

export const HOUR = 3_600_000;
export const MINUTE = 60_000;

/** Fails the test unless the sous command exited 0. */
export function ok(result: SousResult): void {
  assert.equal(result.code, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
}

/** Turns the workflow's schedule on with sous schedule on, and gives the entry's handled in milliseconds. */
export async function turnOn(w: World, name: string): Promise<number> {
  ok(await w.sous("schedule", "on", name));
  const entry = entries(w).find((e) => e.workflow === name);
  assert.ok(entry, `schedule-state.json has an entry for ${name}`);
  return Date.parse(entry.handled);
}

/** Runs sous _round --at with the time `ms`, and gives the ids it printed. */
export async function roundAt(w: World, ms: number): Promise<string[]> {
  const result = await w.sous("_round", "--at", new Date(ms).toISOString());
  ok(result);
  assert.equal(result.stderr, "");
  return result.stdout.split("\n").filter(Boolean);
}
