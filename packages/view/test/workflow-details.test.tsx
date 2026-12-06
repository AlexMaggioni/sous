import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { RunRow, WorkflowView } from "../src/api/contract.ts";
import { WorkflowDetails } from "../src/pages/workflow-details.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { posts, refusePosts, renderAt } from "./helpers/app.tsx";
import { billing, catalogHome, detailPath, web, workflowViews } from "./helpers/catalog.ts";

// E's details pane of a workflow (app.js:741-749): Start with the inputs, the brief, sous check,
// the last runs and the source file, and the phone's Team and Details tabs.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;
const triage = workflowViews.triage as WorkflowView;
const release = workflowViews["release-notes"] as WorkflowView;

/** The page path of `view`, with ?project=<dir>, or ~ for a user's workflow. */
const pageOf = (view: WorkflowView) => `/workflows/${encodeURIComponent(view.name)}?project=${view.project ? encodeURIComponent(view.project.dir) : "~"}`;

/** Renders the details of `view` alone at its page, with sous serve answering E's home and `run` for a start. */
async function details(view: WorkflowView) {
  await renderAt(<WorkflowDetails workflow={view} />, pageOf(view), catalogHome, { run: "r-new" });
  return within(await screen.findByRole("complementary", { name: "Workflow details" }));
}

/** The input of the workflow's input `name`, labeled by its name and, when required, "required". */
const field = (pane: ReturnType<typeof within>, name: string) => pane.getByRole("textbox", { name: new RegExp(`^${name}\\b`) });

/** A window this many pixels wide: matchMedia answers min-width and max-width queries for it. */
function windowOf(width: number): void {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  });
}

/** Picks `option` in the Base UI select named `name`. */
async function pick(user: UserEvent, pane: ReturnType<typeof within>, name: string, option: string) {
  await user.click(pane.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
}

test("implement-ticket's Start shows its inputs, posts a workflow StartRequest in billing-api, and opens the new run", async () => {
  const user = userEvent.setup();
  const pane = await details(implement);
  expect(pane.getByRole("heading", { level: 2, name: "Start" })).toBeInTheDocument();
  const ticket = field(pane, "ticket");
  expect(ticket.closest(".field")).toHaveTextContent("required");
  expect(ticket).toHaveAttribute("placeholder", "The ticket id or its text");
  const tests = field(pane, "test");
  expect(tests).toHaveValue("pnpm test");
  expect(tests).toHaveAttribute("placeholder", "The command that runs the tests");
  expect(tests.closest(".field")).not.toHaveTextContent("required");
  expect((tests.closest(".field") as HTMLElement).querySelector(".hint")).toBeNull();
  expect(pane.getByText(`in ${billing.name}`)).toBeInTheDocument();
  expect(pane.queryByRole("combobox", { name: "Project" })).toBeNull();

  await user.type(ticket, "TK-150");
  await user.click(pane.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-new"));
  expect(posts).toHaveLength(1);
  expect(posts[0]?.path).toBe("/runs");
  expect(posts[0]?.body).toEqual({ project: billing.dir, size: "workflow", workflow: "implement-ticket", inputs: { ticket: "TK-150", test: "pnpm test" } });
});

test("a refused start shows its err as a toast and stays on the workflow", async () => {
  const user = userEvent.setup();
  const pane = await details(implement);
  const err = "No workflow implement-ticket in /work/billing-api or in ~/.sous/workflows.";
  refusePosts(err);
  await user.type(field(pane, "ticket"), "TK-150");
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await screen.findByText(err)).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(`/workflows/${implement.name}`);
  await waitFor(() => expect(pane.getByRole("button", { name: "Start" })).toBeEnabled());
});

test("a user workflow's Start picks a project, here first, and posts the picked dir", async () => {
  const user = userEvent.setup();
  const pane = await details(triage);
  const project = await pane.findByRole("combobox", { name: "Project" });
  expect(project).toHaveTextContent(catalogHome.here.name);
  await pick(user, pane, "Project", web.name);
  expect(pane.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  await user.type(field(pane, "team"), "ENG");
  await user.click(pane.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ project: web.dir, size: "workflow", workflow: "triage", inputs: { team: "ENG" } });
});

test("release-notes' brief marks {{since}} as a placeholder", async () => {
  const pane = await details(release);
  expect(pane.getByRole("heading", { level: 2, name: "Brief" })).toBeInTheDocument();
  const marks = [...document.querySelectorAll(".box.pre .ph")].map((mark) => mark.textContent);
  expect(marks).toEqual(["{{since}}"]);
  expect(document.querySelector(".box.pre")?.textContent).toBe("Write the release notes for every change since {{since}}. Hand the draft to the person for approval, then post it to #releases.");
});

test("triage's sous check lists its warning", async () => {
  const pane = await details(triage);
  const heading = pane.getByRole("heading", { level: 2, name: "sous check" });
  const section = heading.closest(".sec") as HTMLElement;
  expect(section).toHaveTextContent("the agent triager has no file");
  expect(section.querySelectorAll(".check-line")).toHaveLength(triage.warnings.length);
});

test("a workflow with no problems and no warnings has no sous check section", async () => {
  const pane = await details(implement);
  expect(pane.queryByRole("heading", { level: 2, name: "sous check" })).toBeNull();
});

test("a workflow with problems lists each under sous check", async () => {
  const { team: _team, ...rest } = release;
  const problems = ["team.writer.to names nobody", "start names no member"];
  const broken = await details({ ...rest, problems });
  const section = broken.getByRole("heading", { level: 2, name: "sous check" }).closest(".sec") as HTMLElement;
  expect([...section.querySelectorAll(".check-line")].map((line) => line.textContent)).toEqual(problems);
});

test("a workflow with no runs says No runs yet", async () => {
  const pane = await details(release);
  const section = pane.getByRole("heading", { level: 2, name: /^Last runs/ }).closest(".sec") as HTMLElement;
  expect(section).toHaveTextContent("No runs yet.");
  expect(within(section).queryAllByRole("link")).toHaveLength(0);
});

/** E's ago of whole minutes, as app.js:11 writes it: just now, 34m ago, 6h ago, 2d ago. */
const eAgo = (m: number) => (m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`);

test("the last runs link to each run with its icon, title and age, as E's ago says it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T11:30:00.000Z"));
  const pane = await details(implement);
  const section = pane.getByRole("heading", { level: 2, name: /^Last runs/ }).closest(".sec") as HTMLElement;
  expect(section.querySelector("h2 .n")).toHaveTextContent(String(implement.runs.length));
  const links = within(section).getAllByRole("link");
  expect(links).toHaveLength(implement.runs.length);
  implement.runs.forEach((run: RunRow, at) => {
    const link = links[at] as HTMLElement;
    expect(link).toHaveAttribute("href", router.buildLocation({ to: "/runs/$id", params: { id: run.id } }).href);
    expect(link.querySelector(".t")).toHaveTextContent(run.title);
    const minutes = Math.floor((Date.now() - Date.parse(run.endedAt ?? run.createdAt)) / 60_000);
    expect(link.querySelector(".r")?.textContent).toBe(eAgo(minutes));
    expect(link.querySelector("svg")).not.toBeNull();
  });
  expect(section).not.toHaveTextContent("No runs yet.");
});

test("the source file numbers its lines from 1", async () => {
  const pane = await details(implement);
  expect(pane.getByRole("heading", { level: 2, name: "Source file" })).toBeInTheDocument();
  const code = document.querySelector("pre.code");
  if (!(code instanceof HTMLElement)) throw new Error("no pre.code");
  const numbers = [...code.querySelectorAll(".ln")].map((ln) => ln.textContent);
  const lines = implement.source.replace(/\n$/, "").split("\n");
  expect(numbers[0]).toBe("1");
  expect(numbers).toEqual(lines.map((_, at) => String(at + 1)));
  expect(code.textContent).toBe(lines.map((line, at) => `${at + 1}${line}`).join("\n"));
});

/** Renders the whole workflow page of `view`, as the router does. */
async function page(view: WorkflowView) {
  const project = view.project ? view.project.dir : "~";
  const path = view.project ? detailPath("workflows", view.name, view.project) : `${detailPath("workflows", view.name)}?project=~`;
  await renderAt(<WorkflowPage name={view.name} project={project} />, pageOf(view), catalogHome, { gets: { [path]: view } });
  await screen.findByRole("heading", { level: 1, name: view.name });
}

const runview = () => document.getElementById("runview") as HTMLElement;

test("at 760 wide the Team and Details tabs show, and Details hides the stage's canvas", async () => {
  windowOf(760);
  const user = userEvent.setup();
  await page(implement);
  const tabs = screen.getByRole("tablist");
  expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Team", "Details"]);
  expect(runview()).toHaveClass("tab-team");
  expect(within(tabs).getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");

  await user.click(within(tabs).getByRole("tab", { name: "Details" }));
  expect(runview()).toHaveClass("tab-thread");
  expect(runview()).not.toHaveClass("tab-team");
  expect(within(tabs).getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("complementary", { name: "Workflow details" })).toBeInTheDocument();

  await user.click(within(tabs).getByRole("tab", { name: "Team" }));
  expect(runview()).toHaveClass("tab-team");
});

test("at 1440 wide there is no tablist, and the details pane sits beside the stage", async () => {
  windowOf(1440);
  await page(implement);
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(runview()).not.toHaveClass("tab-team");
  expect(runview()).not.toHaveClass("tab-thread");
  const pane = screen.getByRole("complementary", { name: "Workflow details" });
  expect(within(pane).getByRole("heading", { level: 2, name: "Workflow" })).toBeInTheDocument();
  expect(pane.closest(".pane-slot")?.parentElement).toBe(runview());
  expect(within(pane).getByRole("button", { name: "Start" })).toBeInTheDocument();
});

test("Start is disabled while the post is out, and the run opens once sous serve answers", async () => {
  const user = userEvent.setup();
  const pane = await details(implement);
  const served = globalThis.fetch;
  let answer = () => {};
  const held = new Promise<void>((done) => {
    answer = done;
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") await held;
    return served(input, init);
  });
  await user.type(field(pane, "ticket"), "TK-150");
  const start = pane.getByRole("button", { name: "Start" });
  expect(start).toBeEnabled();

  await user.click(start);
  await waitFor(() => expect(start).toBeDisabled());
  expect(router.state.location.pathname).not.toBe("/runs/r-new");
  answer();
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-new"));
});
