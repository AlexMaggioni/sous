// The kit's fixture folders, recordings changed from the good ones, and the parts of a report.

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KitCheck, KitReport } from "../../src/kit.js";

/** The folder of a fixture connector of test/fixtures/kit. */
export function fixture(name: string): string {
  return fileURLToPath(new URL(`../fixtures/kit/${name}`, import.meta.url));
}

/** The recordings the good connector passes, which the broken ones fail. */
export const GOOD_RECORDINGS = join(fixture("good"), "recordings");

/** A new empty folder in the temp folder, which the test runner removes. */
export function tempFolder(): string {
  return mkdtempSync(join(tmpdir(), "kit-"));
}

/** A case as JSON, for a change to read and change. */
export type Case = any;

/**
 * A copy of the good recordings with changes, by file name: a function changes the case it gets
 * and gives it back, a text is written as the file's text, an object as its JSON, and null
 * removes the file.
 */
export function recordingsWith(changes: Record<string, ((kase: Case) => Case) | string | object | null>): string {
  const folder = tempFolder();
  for (const file of readdirSync(GOOD_RECORDINGS)) copyFileSync(join(GOOD_RECORDINGS, file), join(folder, file));
  for (const [file, change] of Object.entries(changes)) {
    const path = join(folder, file);
    if (change === null) rmSync(path);
    else if (typeof change === "function") writeFileSync(path, JSON.stringify(change(JSON.parse(readFileSync(path, "utf8")))));
    else writeFileSync(path, typeof change === "string" ? change : JSON.stringify(change));
  }
  return folder;
}

/** A recordings folder that holds only the given cases, by file name. */
export function recordingsOf(cases: Record<string, object>): string {
  const folder = tempFolder();
  for (const [file, kase] of Object.entries(cases)) writeFileSync(join(folder, file), JSON.stringify(kase));
  return folder;
}

/** A check of the report, by its number. */
export function checkOf(report: KitReport, number: number): KitCheck {
  const check = report.checks.find((one) => one.check === number);
  assert.ok(check, `The report has no check ${number}: ${JSON.stringify(report.checks)}`);
  return check;
}

/** The numbers of the checks that failed. */
export function failedChecks(report: KitReport): number[] {
  return report.checks.filter((check) => check.status === "failed").map((check) => check.check);
}

/** Asserts that a check failed with a sentence that matches, and that failures has it too. */
export function assertFails(report: KitReport, number: number, sentence: RegExp): void {
  const check = checkOf(report, number);
  assert.equal(check.status, "failed", JSON.stringify(report, null, 2));
  const found = check.sentences.find((one) => sentence.test(one));
  assert.ok(found, `Check ${number} has no sentence like ${sentence}: ${JSON.stringify(check.sentences, null, 2)}`);
  assert.ok(report.failures.includes(found), JSON.stringify(report.failures, null, 2));
  assert.equal(report.ok, false);
}

/** The report's case, by its file name. */
export function caseOf(report: KitReport, file: string) {
  const kase = report.cases.find((one) => one.file === file);
  assert.ok(kase, `The report has no case ${file}: ${JSON.stringify(report.cases)}`);
  return kase;
}
