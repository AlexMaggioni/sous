// What the recovery tests share: a temp home, runs that run in this process or whose worker ended,
// the notes of a run's thread, the notes recovery adds, recovery.json, and a stub whose resume gives
// the record this process's pid again, as a new worker.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, type HomePaths } from "../../src/home.js";
import type { RoundDeps } from "../../src/schedules.js";
import { shownStatus } from "../../src/show.js";
import { createRun, readRecord, readThread, runPaths, updateRecord, type RunRecord } from "../../src/store.js";
import { promptTeam } from "../../src/workflow.js";

export const MINUTE = 60_000;
export const T0 = Date.parse("2026-12-06T06:00:00.000Z");
export const at = (ms: number) => new Date(ms);
export const iso = (ms: number) => new Date(ms).toISOString();

/** A temp home, removed after the test. */
export function tempHome(t: { after(fn: () => void): void }): HomePaths {
  const root = mkdtempSync(join(tmpdir(), "sous-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return homePaths(join(root, "home"));
}

/** The pid of a process that has ended. */
export function deadPid(): number {
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  assert.ok(pid);
  return pid;
}

/** Makes a run on the home with `extra` on its record, running in this process unless `extra` says otherwise, and gives its id. */
export function makeRun(home: HomePaths, id: string, extra: Partial<RunRecord> = {}): string {
  const record: RunRecord = { id, status: "running", pid: process.pid, createdAt: "2026-12-06T06:00:05.000Z", projectDir: home.home, folder: home.home, place: "folder", inputs: {}, brief: "Look.", team: promptTeam(), agents: {}, ...extra };
  createRun(runPaths(home, id), record);
  return id;
}

/** Makes the run's worker gone: its record keeps running with the pid of a process that ended. */
export function kill(home: HomePaths, id: string): void {
  const pid = deadPid();
  updateRecord(runPaths(home, id), (record) => (record.pid = pid));
}

export const statusOf = (home: HomePaths, id: string) => shownStatus(readRecord(runPaths(home, id))!);

/** The notes in the run's thread, in order. */
export function notes(home: HomePaths, id: string): string[] {
  return readThread(runPaths(home, id)).flatMap((item) => ("note" in item ? [item.note] : []));
}

export const resumedNote = (count: number) => `The run's worker stopped, so sous resumed the run (${count} of 3).`;
export const stopNote = (id: string) => `sous resumed this run 3 times after its worker stopped, and stops trying. Run sous resume ${id} to try again.`;

export const recoveryFile = (home: HomePaths) => join(home.home, "recovery.json");

export interface Recovery {
  seen: string[];
  resumes: Record<string, { count: number; last: string }>;
}

export function recovery(home: HomePaths): Recovery {
  assert.ok(existsSync(recoveryFile(home)), "the round wrote recovery.json");
  return JSON.parse(readFileSync(recoveryFile(home), "utf8")) as Recovery;
}

/** A deps whose start fires nothing and whose resume records each id and gives the record this process's pid. */
export function stub(home: HomePaths): { resumed: string[]; deps: RoundDeps } {
  const resumed: string[] = [];
  return {
    resumed,
    deps: {
      start() {
        throw new Error("no schedule fires in this test");
      },
      async resume(id) {
        resumed.push(id);
        updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
      },
    },
  };
}
