import { expect, test } from "vitest";
import type { Need, Project, RunRow, RunStatus } from "../src/api/contract.ts";
import { ageOf, foldKey, groupRuns, shortAge, type RunGroup } from "../src/shell/run-groups.ts";
import { runRow } from "./helpers/app.tsx";

// E's eight runs of shared/data.js, as /api/home lists them: newest first. E's times are minutes
// before now, so each time here is that many minutes before NOW.

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
const web: Project = { name: "web", dir: "/work/web" };
const sous: Project = { name: "sous", dir: "/work/sous" };
// E's S.projects order.
const projects = [billing, web, sous];

interface Times {
  started: number;
  ended?: number;
  need?: number;
}

/** E's run: started and ended are minutes before now, and need is the minutes since its open need. */
function eRun(id: string, project: Project, status: RunStatus, times: Times): RunRow {
  const needs: Need[] = times.need === undefined ? [] : [{ member: "reviewer", kind: "question", seq: 1, text: "Which list?", at: at(times.need) }];
  return {
    ...runRow(id, id, status),
    project,
    createdAt: at(times.started),
    ...(times.ended === undefined ? {} : { endedAt: at(times.ended) }),
    needs,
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

test("by project, E's runs group in E's project order, waiting first, then running, then by age", () => {
  const groups = groupRuns(eRuns, projects, "project", [], NOW);
  expect(groups.map((group) => group.title)).toEqual(["billing-api", "web", "sous"]);
  expect(groups.map((group) => group.key)).toEqual(projects.map((project) => project.dir));
  for (const group of groups) {
    const own = eRuns.filter((run) => run.project.dir === group.key);
    expect(group.runs).toHaveLength(own.length);
    expect(group.waiting).toBe(own.filter((run) => run.status === "waiting").length);
    expect(group.folded).toBe(false);
  }
  expect(ids(named(groups, "billing-api")!.runs)).toEqual(["r-7k2m", "r-3f9a", "r-4a2c", "r-1c5f"]);
  expect(ids(named(groups, "web")!.runs)).toEqual(["r-2b7e", "r-8c1d", "r-6e0b"]);
  expect(ids(named(groups, "sous")!.runs)).toEqual(["r-9d4c"]);
});

test("a run's age is the minutes since its oldest need, else since its start while it runs, else since its end", () => {
  const age = (id: string) => ageOf(eRuns.find((run) => run.id === id)!, NOW);
  expect(["r-7k2m", "r-2b7e", "r-3f9a", "r-8c1d", "r-9d4c", "r-1c5f"].map(age)).toEqual([3, 9, 18, 6, 61, 371]);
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

test("a folded project counts all of its runs and keeps its waiting count, and the others stay open", () => {
  const groups = groupRuns(eRuns, projects, "project", [billing.dir, sous.dir], NOW);
  const folded = named(groups, "billing-api")!;
  expect(folded.folded).toBe(true);
  expect(folded.waiting).toBe(1);
  expect(folded.runs).toHaveLength(eRuns.filter((run) => run.project.dir === billing.dir).length);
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

test("projects group by their dir and show their name, and a project the home does not know comes last", () => {
  const otherWeb: Project = { name: "web", dir: "/elsewhere/web" };
  const runs = [eRun("r-a", otherWeb, "running", { started: 2 }), eRun("r-b", web, "running", { started: 4 })];
  const groups = groupRuns(runs, [web], "project", [], NOW);
  expect(groups.map((group) => [group.key, group.title, ids(group.runs)])).toEqual([
    [web.dir, "web", ["r-b"]],
    [otherWeb.dir, "web", ["r-a"]],
  ]);
});
