import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Home, Project, ScheduleRow } from "../src/api/contract.ts";
import { HomePage } from "../src/pages/home.tsx";
import { homeWith, renderAt } from "./helpers/app.tsx";

// Home's Next section (schedules DESIGN.md, "The page (stage 6)"): one line per schedule that is
// on or held, above Needs you, and the service line when no service is installed. The clock stands
// at 16:30 local time on 2026-12-06, so a time today reads HH:MM and one of another day carries
// its date.

const web: Project = { name: "web", dir: "/work/web" };
const billing: Project = { name: "billing-api", dir: "/work/billing-api" };

const NOW = new Date(2026, 11, 6, 16, 30);
const SERVICE_LINE = "Schedules fire while this sous serve runs. sous service install starts it at each login.";
const HOLD = "The on: block of digest changed since it was turned on. Run sous schedule on digest in /work/web to accept it.";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** A local time on `day` of December 2026, as the ISO string the contract carries. */
const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).toISOString();

const triager: ScheduleRow = { project: web, workflow: "triager", file: `${web.dir}/.sous/workflows/triager.md`, cron: "0 * * * *", state: "on", next: at(6, 17, 0) };
const scout: ScheduleRow = { project: billing, workflow: "scout", file: `${billing.dir}/.sous/workflows/scout.md`, cron: "0 9 * * *", state: "on", next: at(7, 9, 0) };
const digest: ScheduleRow = { project: web, workflow: "digest", file: `${web.dir}/.sous/workflows/digest.md`, cron: "0 9 * * *", state: "held", held: HOLD };

/** /api/home with these schedule rows, and the rest as given. */
const homeOf = (schedules: ScheduleRow[], more: Partial<Home> = {}): Home => ({ ...homeWith([]), schedules, ...more });

/** The home page at /, with sous serve answering `body`, once it shows its h1. */
async function home(body: Home) {
  const { container } = await renderAt(<HomePage />, "/", body);
  await screen.findByRole("heading", { level: 1, name: "Home" });
  return within(container);
}

/** The link of the Next row whose workflow is `workflow`. */
function rowOf(main: ReturnType<typeof within>, workflow: string): HTMLElement {
  const section = main.getByRole("heading", { level: 2, name: /^Next\b/ }).parentElement as HTMLElement;
  const row = within(section)
    .getAllByRole("link")
    .find((link) => link.querySelector(".t")?.textContent === workflow);
  if (!row) throw new Error(`Next has no row of ${workflow}`);
  return row;
}

test("two on rows show above Needs you, each with its workflow, its project and its next time", async () => {
  const main = await home(homeOf([triager, scout]));
  const next = await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  const needs = main.getByRole("heading", { level: 2, name: /^Needs you\b/ });
  expect(next.compareDocumentPosition(needs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const first = rowOf(main, "triager");
  expect(first.textContent).toContain("web");
  // 17:00 falls today, so it reads as HH:MM alone.
  expect(first.textContent).toContain("17:00");
  expect(first.textContent).not.toContain("Dec");

  const second = rowOf(main, "scout");
  expect(second.textContent).toContain("billing-api");
  // 09:00 tomorrow carries its date.
  expect(second.textContent).toContain("09:00");
  expect(second.textContent).toContain("Dec 7");
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("with no service installed, Next says how schedules fire", async () => {
  const without = await home(homeOf([triager], { service: false }));
  await without.findByRole("heading", { level: 2, name: /^Next\b/ });
  expect(without.getByText(SERVICE_LINE)).toBeInTheDocument();
});

test("with a service installed, Next has no service line", async () => {
  const main = await home(homeOf([triager], { service: true }));
  await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  expect(rowOf(main, "triager")).toBeInTheDocument();
  expect(main.queryByText(SERVICE_LINE)).toBeNull();
});

test("no rows and no problem give no Next section", async () => {
  const main = await home(homeOf([], { service: false }));
  await main.findByRole("heading", { level: 2, name: /^Needs you\b/ });
  expect(main.queryByRole("heading", { level: 2, name: /^Next\b/ })).toBeNull();
  expect(main.queryByText(SERVICE_LINE)).toBeNull();
});

test("a held row shows its reason and no time", async () => {
  const main = await home(homeOf([triager, digest]));
  await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  const held = rowOf(main, "digest");
  expect(held.textContent).toContain(HOLD);
  expect(held.textContent).toContain("held");
  expect(held.textContent).not.toMatch(/\d\d:\d\d/);
});

test("each row links to its workflow's page in its project", async () => {
  const main = await home(homeOf([triager, scout, digest]));
  await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  for (const row of [triager, scout, digest]) {
    expect(rowOf(main, row.workflow)).toHaveAttribute("href", `/workflows/${row.workflow}?project=${encodeURIComponent(row.project.dir)}`);
  }
});

test("a row shows its last run's status and its last skip", async () => {
  const skipped: ScheduleRow = {
    ...triager,
    lastRun: { id: "20261206-150000-ab12", status: "failed" },
    lastSkip: { at: at(6, 16, 0), minute: at(6, 16, 0), reason: "Its last run 20261206-150000-ab12 is running." },
  };
  const main = await home(homeOf([skipped]));
  await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  const row = rowOf(main, "triager");
  expect(row.textContent).toContain("Last run failed");
  expect(row.textContent).toContain("Skipped 16:00: Its last run 20261206-150000-ab12 is running.");
});

test("a held row shows its last run's status beside the hold, in the same form as an on row", async () => {
  const lastRun = { id: "20261206-090000-cd34", status: "done" as const };
  const skip = { at: at(6, 16, 0), minute: at(6, 16, 0), reason: "Its last run 20261206-090000-cd34 is running." };
  const main = await home(homeOf([{ ...triager, lastRun }, { ...digest, lastRun, lastSkip: skip }]));
  await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  const lines = (workflow: string) => [...rowOf(main, workflow).querySelectorAll(".s > span")].map((line) => line.textContent);
  expect(lines("triager")).toEqual(["Last run done"]);
  // The held row shows the hold in place of the last skip.
  expect(lines("digest")).toEqual(["Last run done", HOLD]);
});

test("a schedule-state.json that cannot be read shows its problem as a line of Next", async () => {
  const problem = "/home/me/.sous/schedule-state.json cannot be read: Unexpected token } in JSON at position 12.";
  const main = await home(homeOf([], { schedulesProblem: problem }));
  const next = await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  expect(within(next.parentElement as HTMLElement).getByText(problem)).toBeInTheDocument();
});

test("with no rows and only a problem, Next's heading has no count", async () => {
  const problem = "/home/me/.sous/schedule-state.json cannot be read: Unexpected token } in JSON at position 12.";
  const main = await home(homeOf([], { schedulesProblem: problem }));
  const next = await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  expect(next.textContent).toBe("Next");
});

test("Next never shows an awake notice, since the sous serve that sends the page is awake", async () => {
  const main = await home(homeOf([triager, digest], { service: false }));
  const next = await main.findByRole("heading", { level: 2, name: /^Next\b/ });
  // Past the heading and the rows, the section's one line is the service line.
  const lines = [...(next.parentElement as HTMLElement).children].filter((child) => child !== next && !child.classList.contains("rows"));
  expect(lines.map((line) => line.textContent)).toEqual([SERVICE_LINE]);
  // No part of the awake notice shows anywhere on the page.
  expect(document.body.textContent).not.toContain("Nothing fires schedules now");
  expect(document.body.textContent).not.toContain("Run sous serve");
});
