import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Run } from "../src/api/contract.ts";
import { RunPage } from "../src/pages/run.tsx";
import { homeWith, renderAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The mark in a run's head (schedules DESIGN.md, "The page (stage 6)"): a run a schedule started
// says "Started by the schedule of triager at 15:00", and the name links to the workflow's page in
// the schedule's project. The minute shows in the test's own zone. The clock stands at 16:30 local
// time on 2026-12-06, so a minute of that day reads HH:MM, and one of another day carries its date.

const NOW = new Date(2026, 11, 6, 16, 30);
const PROJECT = "/work/web app";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const base = runs["r-7k2m"] as Run;

/** r-7k2m, started by the schedule of triager in PROJECT at `minute`, or by no schedule. */
function scheduled(minute?: Date): Run {
  const { schedule: _schedule, ...rest } = base;
  return minute ? { ...rest, schedule: { project: PROJECT, workflow: "triager", minute: minute.toISOString() } } : rest;
}

/** The meta line of the run's head, once the page has read the run from /api/runs/<id>. */
async function meta(run: Run): Promise<HTMLElement> {
  await renderAt(<RunPage id={run.id} search={{}} visited={0} />, `/runs/${run.id}`, homeWith([]), {
    gets: { [`/api/runs/${run.id}`]: run },
  });
  await screen.findByRole("heading", { level: 1, name: run.title });
  const found = document.querySelector(".run-top .meta");
  if (!(found instanceof HTMLElement)) throw new Error("the run head has no meta");
  return found;
}

/** The meta's span that says which schedule started the run, or undefined. */
const mark = (line: HTMLElement) => [...line.querySelectorAll(":scope > span")].find((span) => span.textContent?.startsWith("Started by the schedule"));

test("a run a schedule started says so, with the minute as HH:MM in local time", async () => {
  const line = await meta(scheduled(new Date(2026, 11, 6, 15, 0)));
  expect(mark(line)?.textContent).toBe("Started by the schedule of triager at 15:00");
});

test("the schedule's name links to the workflow's page in the schedule's project", async () => {
  const line = await meta(scheduled(new Date(2026, 11, 6, 15, 0)));
  const link = mark(line)?.querySelector("a");
  expect(link?.textContent).toBe("triager");
  // The router writes a space of the search as "+", so the test reads the href as a URL does.
  const href = new URL(link?.getAttribute("href") ?? "", "http://127.0.0.1");
  expect(href.pathname).toBe("/workflows/triager");
  expect([...href.searchParams]).toEqual([["project", PROJECT]]);
});

test("a minute of another day carries its date", async () => {
  const line = await meta(scheduled(new Date(2026, 11, 5, 9, 15)));
  expect(mark(line)?.textContent).toBe("Started by the schedule of triager at Dec 5, 09:15");
});

test("a run no schedule started has no such line", async () => {
  const line = await meta(scheduled());
  expect(line.textContent).toContain(base.id);
  expect(mark(line)).toBeUndefined();
  expect(line.textContent).not.toContain("schedule");
});
