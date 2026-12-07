/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Project, ScheduleRow, WorkflowSchedule, WorkflowView } from "../src/api/contract.ts";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { fetched, holdPolls, homeReads, posts, refusePosts, renderAt } from "./helpers/app.tsx";
import { billing, catalogHome, detailPath, web, workflowViews } from "./helpers/catalog.ts";

// The schedule of a workflow's page (schedules DESIGN.md, "The page (stage 6)"): a section between
// Start and Brief with said, the cron line, the inputs and hands-off, and one line per row with
// its project, state, next time and buttons. A button posts {project, workflow, on} to /schedules.
// The clock stands at 16:30 local time on 2026-12-06.

const NOW = new Date(2026, 11, 6, 16, 30);
const HOLD = "The on: block of implement-ticket changed since it was turned on. Run sous schedule on implement-ticket in /work/billing-api to accept it.";

let undoPolls: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  undoPolls?.();
  undoPolls = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;
const triage = workflowViews.triage as WorkflowView;

/** A local time on `day` of December 2026, as the ISO string the contract carries. */
const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).toISOString();

const weekdays: WorkflowSchedule = { cron: "0 9 * * 1-5", said: "every weekday at 09:00", inputs: { ticket: "TK-150" }, handsOff: true, rows: [] };

/** A row of implement-ticket's schedule, or of `workflow`'s, in `project`. */
function row(project: Project, state: ScheduleRow["state"], more: Partial<ScheduleRow> = {}, workflow = implement): ScheduleRow {
  return { project, workflow: workflow.name, file: workflow.file, cron: weekdays.cron, state, ...(state === "on" ? { next: at(7, 9, 0) } : {}), ...more };
}

/** implement-ticket with this schedule, or with none. */
const withSchedule = (schedule?: WorkflowSchedule, view: WorkflowView = implement): WorkflowView => {
  const { schedule: _schedule, ...rest } = view;
  return schedule ? { ...rest, schedule } : rest;
};

/** The path the page reads `view` at. */
const readPath = (view: WorkflowView) => (view.project ? detailPath("workflows", view.name, view.project) : `${detailPath("workflows", view.name)}?project=~`);

/**
 * Renders the workflow page of `view`, and gives the gets sous serve answers, so a test can change
 * what the next read of the workflow gives.
 */
async function show(view: WorkflowView) {
  const project = view.project ? view.project.dir : "~";
  const page = `/workflows/${encodeURIComponent(view.name)}?project=${view.project ? encodeURIComponent(project) : "~"}`;
  const gets: Record<string, unknown> = { [readPath(view)]: view };
  await renderAt(<WorkflowPage name={view.name} project={project} />, page, catalogHome, { gets });
  await screen.findByRole("heading", { level: 1, name: view.name });
  return gets;
}

/** The Schedule section, once it shows. */
async function section(): Promise<HTMLElement> {
  const heading = await screen.findByRole("heading", { level: 2, name: "Schedule" });
  return heading.closest(".sec") as HTMLElement;
}

/** The line of the schedule's row in `project`. */
function lineOf(sec: HTMLElement, project: Project): HTMLElement {
  const line = [...sec.querySelectorAll<HTMLElement>(".row")].find((each) => each.querySelector(".t")?.textContent === project.name);
  if (!line) throw new Error(`the schedule has no line for ${project.name}`);
  return line;
}

test("a project's workflow with no row shows said, the cron line, the inputs, hands-off and Turn on, between Start and Brief", async () => {
  await show(withSchedule(weekdays));
  const sec = await section();
  const headings = [...document.querySelectorAll(".details-body .sec > h2")].map((h) => h.textContent);
  expect(headings.indexOf("Schedule")).toBe(headings.indexOf("Start") + 1);
  expect(headings.indexOf("Brief")).toBe(headings.indexOf("Schedule") + 1);

  expect(within(sec).getByText("every weekday at 09:00")).toBeInTheDocument();
  expect(within(sec).getByText("0 9 * * 1-5")).toBeInTheDocument();
  expect(sec.textContent).toContain("ticket");
  expect(sec.textContent).toContain("TK-150");
  expect(sec.textContent).toContain("Hands-off");
  const line = lineOf(sec, billing);
  expect(line.querySelector(".r")?.textContent).toBe("off");
  expect(within(line).getByRole("button", { name: "Turn on" })).toBeEnabled();
  expect(within(sec).queryByRole("button", { name: "Turn off" })).toBeNull();
});

test("Turn on posts the project, the workflow's name and on, then reads the workflow and home again", async () => {
  const user = userEvent.setup();
  undoPolls = holdPolls();
  const gets = await show(withSchedule(weekdays));
  const sec = await section();
  await waitFor(() => expect(homeReads()).toBeGreaterThan(0));
  const homeBefore = homeReads();
  const workflowBefore = fetched.filter((path) => path === readPath(implement)).length;

  gets[readPath(implement)] = withSchedule({ ...weekdays, rows: [row(billing, "on")] });
  await user.click(within(lineOf(sec, billing)).getByRole("button", { name: "Turn on" }));

  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/schedules", contentType: "application/json", body: { project: billing.dir, workflow: "implement-ticket", on: true } });
  const after = await section();
  expect(await within(lineOf(after, billing)).findByRole("button", { name: "Turn off" })).toBeInTheDocument();
  expect(fetched.filter((path) => path === readPath(implement)).length).toBeGreaterThan(workflowBefore);
  await waitFor(() => expect(homeReads()).toBeGreaterThan(homeBefore));
});

test("an on row shows its next time and has Turn off, which posts on false", async () => {
  const user = userEvent.setup();
  await show(withSchedule({ ...weekdays, rows: [row(billing, "on")] }));
  const line = lineOf(await section(), billing);
  expect(line.querySelector(".r")?.textContent).toBe("on, next at Dec 7, 09:00");
  expect(within(line).queryByRole("button", { name: /^Turn on/ })).toBeNull();
  await user.click(within(line).getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ project: billing.dir, workflow: "implement-ticket", on: false });
});

test("a held row shows its reason, then Turn on again and Turn off", async () => {
  const user = userEvent.setup();
  await show(withSchedule({ ...weekdays, rows: [row(billing, "held", { held: HOLD })] }));
  const line = lineOf(await section(), billing);
  expect(line.querySelector(".r")?.textContent).toBe("held");
  expect(within(line).getByText(HOLD)).toBeInTheDocument();
  const buttons = within(line).getAllByRole("button");
  expect(buttons.map((button) => button.textContent)).toEqual(["Turn on again", "Turn off"]);
  await user.click(within(line).getByRole("button", { name: "Turn on again" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ project: billing.dir, workflow: "implement-ticket", on: true });
});

test("a refusal's err shows as a toast, and the button works again", async () => {
  const user = userEvent.setup();
  await show(withSchedule(weekdays));
  const err = "implement-ticket has problems, so its schedule cannot turn on:\n  on.inputs: The input ticket is required.";
  refusePosts(err);
  const turnOn = within(lineOf(await section(), billing)).getByRole("button", { name: "Turn on" });
  await user.click(turnOn);
  expect(await screen.findByText((_text, element) => element?.tagName === "P" && element.textContent === err)).toBeInTheDocument();
  await waitFor(() => expect(turnOn).toBeEnabled());
  await user.click(turnOn);
  await waitFor(() => expect(posts).toHaveLength(2));
});

// After a post, the workflow and home both read again, and the post settles once both are back. In
// the page the workflow's read can land first, so the row is gone before the refusal settles. This
// test holds home's reads until the row is gone, to give that order.
test("a refusal's err shows as a toast even when the next read drops the schedule and its row", async () => {
  const user = userEvent.setup();
  const gets = await show(withSchedule(weekdays));
  const err = "implement-ticket has no on: block, so it has no schedule.";
  refusePosts(err);
  const answer = vi.mocked(fetch).getMockImplementation();
  if (!answer) throw new Error("fetch has no stand-in");
  let letHome = () => {};
  const homeHeld = new Promise<void>((done) => {
    letHome = done;
  });
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === "/api/home" && init?.method !== "POST") await homeHeld;
    return answer(input, init);
  });
  const turnOn = within(lineOf(await section(), billing)).getByRole("button", { name: "Turn on" });
  gets[readPath(implement)] = withSchedule(undefined);
  await user.click(turnOn);
  await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Schedule" })).toBeNull());
  expect(turnOn).not.toBeInTheDocument();
  letHome();
  expect(await screen.findByText((_text, element) => element?.tagName === "P" && element.textContent === err)).toBeInTheDocument();
});

test("a home folder's workflow shows the command to type in a project and no Turn on of its own, with its rows and their buttons", async () => {
  const command = "sous schedule on triage";
  const schedule: WorkflowSchedule = {
    cron: "*/15 * * * *",
    said: "every 15 minutes",
    inputs: { team: "ENG" },
    handsOff: false,
    command,
    rows: [row(web, "on", {}, triage), row(billing, "off", {}, triage)],
  };
  const user = userEvent.setup();
  await show(withSchedule(schedule, triage));
  const sec = await section();
  expect(within(sec).getByText(command)).toBeInTheDocument();
  expect(within(lineOf(sec, web)).getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  expect(within(lineOf(sec, billing)).getByRole("button", { name: "Turn on" })).toBeInTheDocument();
  expect(within(sec).getAllByRole("button", { name: /^Turn on/ })).toHaveLength(1);
  await user.click(within(lineOf(sec, billing)).getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ project: billing.dir, workflow: "triage", on: true });
});

test("a home folder's workflow with no row shows the command and no button", async () => {
  await show(withSchedule({ ...weekdays, command: "sous schedule on triage" }, triage));
  const sec = await section();
  expect(within(sec).getByText("sous schedule on triage")).toBeInTheDocument();
  expect(within(sec).queryByRole("button", { name: /^Turn/ })).toBeNull();
});

test("a project's copy of a home folder's workflow, with the command set, shows no off line and no Turn on (decision 72)", async () => {
  // As the service's page reads it: the serve folder is the home folder, and its project's copy is
  // the home's workflow file, so the schedule carries the command.
  const command = "sous schedule on implement-ticket";
  await show(withSchedule({ ...weekdays, command }, implement));
  const sec = await section();
  expect(within(sec).getByText(command)).toBeInTheDocument();
  expect(sec.querySelectorAll(".row")).toHaveLength(0);
  expect(within(sec).queryByRole("button", { name: /^Turn/ })).toBeNull();
});

test("a project's copy with the command set keeps its rows and their buttons, and adds no off line", async () => {
  await show(withSchedule({ ...weekdays, command: "sous schedule on implement-ticket", rows: [row(web, "on")] }, implement));
  const sec = await section();
  expect([...sec.querySelectorAll(".row .t")].map((t) => t.textContent)).toEqual([web.name]);
  expect(within(lineOf(sec, web)).getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  expect(within(sec).queryByRole("button", { name: /^Turn on/ })).toBeNull();
});

test("a cron line said has no words for shows alone", async () => {
  const { said: _said, ...plain } = weekdays;
  await show(withSchedule({ ...plain, cron: "0 9 1 1 *" }));
  const sec = await section();
  expect(within(sec).getByText("0 9 1 1 *")).toBeInTheDocument();
  expect(sec.textContent).not.toContain("every");
});

test("a schedule-state.json that cannot be read shows its problem in the section", async () => {
  const problem = "/home/me/.sous/schedule-state.json cannot be read: Unexpected end of JSON input.";
  await show(withSchedule({ ...weekdays, problem }));
  const sec = await section();
  expect(within(sec).getByText(problem)).toBeInTheDocument();
});

test("with a problem, the project's workflow shows no off line and no Turn on, since its state is not known", async () => {
  const problem = "/home/me/.sous/schedule-state.json cannot be read: Unexpected end of JSON input.";
  await show(withSchedule({ ...weekdays, problem }));
  const sec = await section();
  expect(sec.querySelectorAll(".row")).toHaveLength(0);
  expect(within(sec).queryByRole("button", { name: /^Turn/ })).toBeNull();
});

test("a workflow with no schedule has no Schedule section", async () => {
  await show(withSchedule(undefined));
  await screen.findByRole("heading", { level: 2, name: "Brief" });
  expect(screen.queryByRole("heading", { level: 2, name: "Schedule" })).toBeNull();
});

const styles = join(import.meta.dirname, "..", "src", "styles");
const css = ["style.css", "flow.css"].map((file) => readFileSync(join(styles, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");

/** The selectors of each rule that takes the outline away. */
const noOutline = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) => /outline:\s*(?:none|0)\b/.test(rule[2] as string)).flatMap((rule) => (rule[1] as string).split(","));

test("Tab reaches Turn on, with the page's focus ring, and Enter posts", async () => {
  const user = userEvent.setup();
  await show(withSchedule(weekdays));
  const turnOn = within(lineOf(await section(), billing)).getByRole("button", { name: "Turn on" });
  for (let tab = 0; tab < 40 && document.activeElement !== turnOn; tab++) await user.tab();
  expect(turnOn).toHaveFocus();
  // style.css draws the ring on every :focus-visible, and no rule takes it from this button.
  expect(css).toMatch(/(?:^|\n)\s*:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  expect(noOutline.length).toBeGreaterThan(0);
  for (const selector of noOutline) expect(turnOn.matches(selector.trim()), `${selector.trim()} takes Turn on's outline`).toBe(false);
  await user.keyboard("{Enter}");
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ project: billing.dir, workflow: "implement-ticket", on: true });
});
