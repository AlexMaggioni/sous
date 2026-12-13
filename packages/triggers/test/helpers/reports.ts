// What the report tests share: the recorder connector's files and trigger, the part with the
// test's secrets, a fire with a whole delivery, a run's events on the stand-in engine, what the
// recorder was sent, and what reports.json follows.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import type { EventView, StatusEvent } from "@sous-run/sdk";
import type { triggersPart, TriggersOptions } from "../../src/index.js";
import { setup, type Setup } from "./part.js";

export const RECORDER = fileURLToPath(new URL("../fixtures/recorder", import.meta.url));
export const T0 = new Date("2027-01-04T10:00:00.000Z");
export const TOKEN = "tok-3141";
export const SECRETS = { RECORDER_TOKEN: TOKEN, STAND_IN_TOKEN: "stand-in-token" };

const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** The files the recorder works with: where it writes, and the two files that make it fail or wait. */
export function recorderFiles() {
  const dir = mkdtempSync(join(tmpdir(), "sous-reports-"));
  folders.push(dir);
  return { record: join(dir, "record.jsonl"), fail: join(dir, "fail"), hold: join(dir, "hold") };
}

export type Files = ReturnType<typeof recorderFiles>;

/** A connector trigger named `name` on the recorder, with its files as settings and more lines. */
export function recorderTrigger(name: string, files: Files, ...more: string[]): string {
  return [
    `  ${name}:`,
    `    connector: ${RECORDER}`,
    `    settings: { record: "${files.record}", fail: "${files.fail}", hold: "${files.hold}" }`,
    "    secrets: [RECORDER_TOKEN]",
    "    workflow: w",
    ...more.map((line) => `    ${line}`),
  ].join("\n");
}

/** The part's factory, with the test's options. */
export const maker =
  (part: typeof triggersPart, more: TriggersOptions = {}) =>
  (options: TriggersOptions = {}) =>
    part({ ...more, ...options });

/** The part on a project whose file has these triggers, with the test's secrets in the home's secrets.env. */
export async function open(part: typeof triggersPart, triggers: string[], more: TriggersOptions = {}): Promise<Setup> {
  const s = await setup(maker(part, more), `triggers:\n${triggers.join("\n")}\n`, T0);
  await s.secrets(Object.entries(SECRETS).map(([name, value]) => `${name}=${value}\n`).join(""));
  return s;
}

/** A delivery given whole to a fire. */
export const delivery = (id: string, item = `tracker:${id}`) => ({
  id,
  source: "tracker",
  kind: "labeled",
  item,
  title: `Ticket ${id}`,
  at: "2027-01-04T09:59:00.000Z",
  fields: { label: "sous" },
  raw: { id },
});

/** Fires the trigger with a delivery, and gives the run it started. */
export async function fire(s: Setup, name: string, id: string, item?: string): Promise<string> {
  const answer = await s.call("POST", ["fire"], { body: { project: s.project, name, delivery: delivery(id, item) } });
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const line = answer.json as { outcome: string; run?: string };
  assert.ok(line.run, `the fire started no run: ${JSON.stringify(line)}`);
  return line.run;
}

/** The root status event `seq` of a run. */
export const status = (seq: number, value: StatusEvent["status"], reason?: string): StatusEvent => ({ seq, at: T0.toISOString(), frame: "", kind: "status" as const, status: value, ...(reason ? { reason } : {}) });
export const approval = (seq: number, entry: string, text: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "approval" as const, entry, text, exits: ["yes", "no"], inputs: [] });
export const approved = (seq: number, entry: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "approved" as const, entry, exit: "yes" });
export const blocked = (seq: number, reason: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "blocked" as const, entry: "implement", reason });

/** Sets a run's status and adds events to it on the stand-in engine. */
export function runIs(s: Setup, run: string, now: string, ...events: EventView[]): void {
  s.engine.statuses.set(run, now);
  s.engine.events.set(run, [...(s.engine.events.get(run) ?? []), ...events]);
}

export interface Sent {
  status: string;
  text: string;
  run: string;
  item?: string;
  link?: string;
  results: Record<string, string>;
  settings: Record<string, unknown>;
  delivery: { id: string };
  token?: string;
  failed: boolean;
}

/** The reports the recorder was sent, in order. */
export function sent(files: Files): Sent[] {
  if (!existsSync(files.record)) return [];
  return readFileSync(files.record, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Sent);
}

export interface Followed {
  run: string;
  read: number;
  readAt?: string;
  checked?: string;
  reports: Array<{ status: string; tries: number; next?: string }>;
}

/** The runs reports.json follows. */
export function followed(s: Setup): Followed[] {
  const path = join(s.home, "triggers", "reports.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { runs: Followed[] }).runs : [];
}

export const followedRun = (s: Setup, run: string) => followed(s).find((one) => one.run === run);

/** Waits until `check` gives a value that is not false or undefined, and gives it. */
export async function until<T>(what: string, check: () => T | false | undefined | Promise<T | false | undefined>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value !== false && value !== undefined) return value;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 15));
  }
}

/** Waits a little in real time, so work the part should not do has had the time to show. */
export const quiet = () => new Promise((done) => setTimeout(done, 300));

/** Moves the clock to `ms` after T0 and ticks. */
export async function tickAt(s: Setup, ms: number): Promise<void> {
  s.clock.now = new Date(T0.getTime() + ms);
  await s.part.tick!();
}

/** Waits until the part has read the run's events up to `seq` and sent or dropped every report. */
export async function settled(s: Setup, run: string, seq: number): Promise<void> {
  await until(`run ${run} read to ${seq} with nothing to send`, () => {
    const one = followedRun(s, run);
    return one === undefined || (one.read >= seq && one.reports.length === 0);
  });
}

/** Waits until the run is no longer in reports.json. */
export const dropped = (s: Setup, run: string) => until(`run ${run} out of reports.json`, () => followedRun(s, run) === undefined);

export const iso = (ms: number) => new Date(T0.getTime() + ms).toISOString();
