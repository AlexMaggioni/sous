import type { Project, RunRow, ShownStatus } from "@sous-run/sdk";
import { expect, test } from "vitest";
import { ageOf, folderName, foldKey, groupRuns, needsYou, shortAge, type RunGroup } from "../src/shell/run-groups.ts";
import { runRow } from "./helpers/app.tsx";

// E's eight runs of shared/data.js, as GET /runs lists them: newest first. E's times are minutes
// before now, so each time here is that many minutes before NOW. A run's project is its folder.

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
const web: Project = { name: "web", dir: "/work/web" };
const sous: Project = { name: "sous", dir: "/work/sous" };
// E's S.projects order, as GET /projects lists them.
const projects = [billing, web, sous];

interface Times {
  started: number;
  ended?: number;
  need?: number;
}

/** E's run: started and ended are minutes before now, and need is the minutes since its open question. */
function eRun(id: string, project: Project, status: ShownStatus, times: Times): RunRow {
  return {
    ...runRow(id, id, status),
    project: project.dir,
    createdAt: at(times.started),
    ...(times.ended === undefined ? {} : { endedAt: at(times.ended) }),
    waits: times.need === undefined ? [] : [{ kind: "question", entry: "review.1", text: "Which list?", since: at(times.need) }],
  };
}

const eRuns: RunRow[] = [
  eRun("r-7k2m", billing, "waiting", { started: 34, need: 3 }),
  eRun("r-3f9a", billing, "running", { started: 18 }),
  eRun("r-8c1d", web, "running", { started: 6 }),
  eRun("r-2b7e", web, "waiting", { started: 14, need: 9 }),
  eRun("r-9d4c", sous, "done", { started: 95, ended: 61 }),
  eRun("r-4a2c", billing, "done", { started: 220, ended: 162 }),
  eRun("r-6e0b", web, "stopped", { started: 300, ended: 280 }),
  eRun("r-1c5f", billing, "failed", { started: 400, ended: 371 }),
].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

const ids = (runs: RunRow[]) => runs.map((run) => run.id);
const named = (groups: RunGroup[], title: string) => groups.find((group) => group.title === title);

test("by project, E's runs group in the order of GET /projects, waiting first, then running, then by age", () => {
  const groups = groupRuns(eRuns, projects, "project", [], NOW);
  expect(groups.map((group) => group.title)).toEqual(["billing-api", "web", "sous"]);
  expect(groups.map((group) => group.key)).toEqual(projects.map((project) => project.dir));
  for (const group of groups) {
    const own = eRuns.filter((run) => run.project === group.key);
    expect(group.runs).toHaveLength(own.length);
    expect(group.waiting).toBe(own.filter((run) => run.waits.length > 0).length);
    expect(group.folded).toBe(false);
  }
  expect(ids(named(groups, "billing-api")!.runs)).toEqual(["r-7k2m", "r-3f9a", "r-4a2c", "r-1c5f"]);
  expect(ids(named(groups, "web")!.runs)).toEqual(["r-2b7e", "r-8c1d", "r-6e0b"]);
  expect(ids(named(groups, "sous")!.runs)).toEqual(["r-9d4c"]);
});

test("a run's age is the minutes since its oldest wait, else since its start while it runs, else since its end", () => {
  const age = (id: string) => ageOf(eRuns.find((run) => run.id === id)!, NOW);
  expect(["r-7k2m", "r-2b7e", "r-3f9a", "r-8c1d", "r-9d4c", "r-1c5f"].map(age)).toEqual([3, 9, 18, 6, 61, 371]);
  const two = eRun("r-tw0w", web, "waiting", { started: 40, need: 12 });
  const newer = { kind: "question" as const, entry: "build.1", text: "Which port?", since: at(2) };
  expect(ageOf({ ...two, waits: [newer, ...two.waits] }, NOW)).toBe(12);
  const ended = eRun("r-0000", web, "interrupted", { started: 50 });
  expect(ageOf(ended, NOW)).toBe(50);
  expect([0, 1, 59, 60, 162, 371].map(shortAge)).toEqual(["now", "1m", "59m", "1h", "2h", "6h"]);
});

test("by status, the groups are Needs you, Running and Finished, each in E's order", () => {
  const groups = groupRuns(eRuns, projects, "status", [], NOW);
  expect(groups.map((group) => [group.title, ids(group.runs)])).toEqual([
    ["Needs you", ["r-7k2m", "r-2b7e"]],
    ["Running", ["r-8c1d", "r-3f9a"]],
    ["Finished", ["r-9d4c", "r-4a2c", "r-6e0b", "r-1c5f"]],
  ]);
  for (const group of groups) expect(group.folded).toBe(false);
});

test("a run needs you when it runs or waits and has a wait, so a stopped run with an open question is finished, and a waiting run with no wait is at work", () => {
  const asking = eRun("r-as1k", web, "running", { started: 20, need: 4 });
  const stopped = eRun("r-st0p", web, "stopped", { started: 40, ended: 30, need: 35 });
  const quiet = eRun("r-qu1t", web, "waiting", { started: 5 });
  expect([asking, stopped, quiet].map(needsYou)).toEqual([true, false, false]);
  const groups = groupRuns([asking, stopped, quiet], projects, "status", [], NOW);
  expect(groups.map((group) => [group.title, ids(group.runs), group.waiting])).toEqual([
    ["Needs you", ["r-as1k"], 1],
    ["Running", ["r-qu1t"], 0],
    ["Finished", ["r-st0p"], 0],
  ]);
});

test("a folded project counts all of its runs and keeps its waiting count, and the others stay open", () => {
  const groups = groupRuns(eRuns, projects, "project", [billing.dir, sous.dir], NOW);
  const folded = named(groups, "billing-api")!;
  expect(folded.folded).toBe(true);
  expect(folded.waiting).toBe(1);
  expect(folded.runs).toHaveLength(eRuns.filter((run) => run.project === billing.dir).length);
  expect(named(groups, "sous")!.folded).toBe(true);
  const open = named(groups, "web")!;
  expect(open.folded).toBe(false);
  expect(ids(open.runs)).toEqual(["r-2b7e", "r-8c1d", "r-6e0b"]);
});

test("a status group folds by status:<key>, and a project's dir folds no status group", () => {
  const groups = groupRuns(eRuns, projects, "status", ["status:running", billing.dir], NOW);
  expect(groups.map((group) => [group.key, group.folded])).toEqual([
    ["needs", false],
    ["running", true],
    ["finished", false],
  ]);
  expect(foldKey("status", "needs")).toBe("status:needs");
  expect(foldKey("project", billing.dir)).toBe(billing.dir);
});

test("projects group by their dir and show their name, and a folder GET /projects does not list comes last, named by its last part", () => {
  const otherWeb: Project = { name: "web", dir: "/elsewhere/web" };
  const runs = [eRun("r-a", otherWeb, "running", { started: 2 }), eRun("r-b", web, "running", { started: 4 })];
  const groups = groupRuns(runs, [web], "project", [], NOW);
  expect(groups.map((group) => [group.key, group.title, ids(group.runs)])).toEqual([
    [web.dir, "web", ["r-b"]],
    [otherWeb.dir, "web", ["r-a"]],
  ]);
});

test("a project GET /projects lists with no run makes no group", () => {
  const groups = groupRuns([eRun("r-b", web, "running", { started: 4 })], projects, "project", [], NOW);
  expect(groups.map((group) => group.key)).toEqual([web.dir]);
});

test("a folder's name is its last part, with or without a trailing slash", () => {
  expect(folderName("/work/billing-api")).toBe("billing-api");
  expect(folderName("/work/web/")).toBe("web");
  expect(folderName("/")).toBe("/");
});
