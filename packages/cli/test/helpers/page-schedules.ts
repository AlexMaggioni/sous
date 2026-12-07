// What the tests of the page's schedule data share: a temp folder with a sous home and two git
// projects, billing-api and web, a workflow file with an on: block, a run record, and sous
// schedule on and off called in this process for a project.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureHome, homePaths, type HomePaths } from "../../src/home.js";
import { schedule } from "../../src/schedules.js";
import { createRun, runPaths, type RunRecord } from "../../src/store.js";
import { teamOfNames } from "../../src/workflow.js";
import { git } from "./world.js";

export interface Place {
  dir: string;
  home: HomePaths;
  /** A git project, where the page's sous serve starts. */
  billing: string;
  /** Another git project. */
  web: string;
}

/** A temp folder with an empty sous home and two git projects. It goes when the test ends. */
export function place(t: { after(fn: () => void): void }): Place {
  const dir = mkdtempSync(join(tmpdir(), "sous-page-schedules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const billing = join(dir, "billing-api");
  const web = join(dir, "web");
  for (const project of [billing, web]) {
    mkdirSync(project, { recursive: true });
    git(project, "init", "--quiet");
  }
  return { dir, home: ensureHome(homePaths(join(dir, "sous"))), billing, web };
}

/** A workflow with one member and the input label, and `on` as its on: block lines. */
export function flow(...on: string[]): string {
  return ["---", "inputs:", "  label: { default: bug }", ...on, "team:", "  scout:", "    to: [done]", "---", "Look for {{label}} tickets.", ""].join("\n");
}

/** The on: block lines of a schedule with this cron line. */
export const block = (cron: string) => ["on:", `  schedule: "${cron}"`];

/** Writes a file, with its folders, and gives its path. */
export function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** Writes a project's workflow file, <project>/.sous/workflows/<name>.md, and gives its path. */
export const projectFlow = (project: string, name: string, text: string) => put(join(project, ".sous", "workflows", `${name}.md`), text);

/** Writes a home folder's workflow file, <home>/workflows/<name>.md, and gives its path. */
export const homeFlow = (home: HomePaths, name: string, text: string) => put(join(home.workflows, `${name}.md`), text);

/** Runs sous schedule on or off for the workflow in the project, and fails the test unless it gives 0. */
export function turn(home: HomePaths, word: "on" | "off", name: string, project: string): void {
  const said: string[] = [];
  const code = schedule(home, [word, name], true, project, (line) => said.push(line));
  assert.equal(code, 0, said.join("\n"));
}

/** Writes a run record that is done, in this project. */
export function makeRun(home: HomePaths, id: string, project: string, more: Partial<RunRecord> = {}): void {
  const { team } = teamOfNames(["builder"]);
  assert.ok(team);
  createRun(runPaths(home, id), {
    id,
    status: "done",
    createdAt: "2026-12-05T10:00:00.000Z",
    endedAt: "2026-12-05T10:30:00.000Z",
    result: "Done.",
    projectDir: project,
    folder: project,
    place: "folder",
    inputs: {},
    brief: "Look for bug tickets.",
    team,
    agents: { builder: { program: "claude" } },
    ...more,
  });
}
