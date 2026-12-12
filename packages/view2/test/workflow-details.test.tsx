import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { RunRow, StartRequest, WorkflowView } from "@sous-run/sdk";
import { WorkflowDetails } from "../src/pages/workflow-details.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { acts, refusePosts, renderAt, runRow, type World } from "./helpers/app.tsx";
import { billing, catalogWorld, projects, sousProject, web, workflowViews } from "./helpers/catalog.ts";

// E's details pane of a workflow (app.js:741-749): Start with the inputs, sous check, the last runs
// and the source file, and the phone's Steps and Details tabs. The projects of GET /projects are
// E's billing-api, web and sous, billing-api first. implement-ticket is billing-api's own workflow,
// release-notes is web's, and triage is the user's.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;
const triage = workflowViews.triage as WorkflowView;
const release = workflowViews["release-notes"] as WorkflowView;

/** The place of `view`: the dir of the project whose file it is, or "~" for the user's workflow. */
const placeOf = (view: WorkflowView) => [billing, web, sousProject].find((project) => view.file.startsWith(`${project.dir}/`))?.dir ?? "~";

/** The page path of `view`, with ?project=<dir>, or ~ for a user's workflow. */
const pageOf = (view: WorkflowView) => {
  const place = placeOf(view);
  return `/workflows/${encodeURIComponent(view.name)}?project=${place === "~" ? "~" : encodeURIComponent(place)}`;
};

/** Renders the details of `view` alone at its page, with sous serve answering E's catalog and r-new for a start. */
async function details(view: WorkflowView, world: World = catalogWorld()) {
  await renderAt(<WorkflowDetails workflow={view} place={placeOf(view)} />, pageOf(view), world, { run: "r-new" });
  return within(await screen.findByRole("complementary", { name: "Workflow details" }));
}

type Pane = Awaited<ReturnType<typeof details>>;

/** The input of the workflow's input `name`, labeled by its name and, when required, "required". */
const field = (pane: Pane, name: string) => pane.getByRole("textbox", { name: new RegExp(`^${name}\\b`) });

/** The section whose h2 is `name`. */
const section = (pane: Pane, name: string | RegExp) => pane.getByRole("heading", { level: 2, name }).closest(".sec") as HTMLElement;

/** The body of the one act the page sent, which must be a POST to /api/v1/runs. */
async function started(): Promise<StartRequest> {
  await waitFor(() => expect(acts()).toHaveLength(1));
  const [post] = acts();
  expect(post?.method).toBe("POST");
  expect(post?.path).toBe("/api/v1/runs");
  return post?.body as StartRequest;
}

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
async function pick(user: UserEvent, pane: Pane, name: string, option: string) {
  await user.click(pane.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
}

test("implement-ticket's Start shows its inputs, posts the workflow's file in billing-api, and opens the new run", async () => {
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
  expect(pane.getByText(`in ${billing.name}`)).toBeInTheDocument();
  expect(pane.queryByRole("combobox", { name: "Project" })).toBeNull();

  await user.type(ticket, "TK-150");
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, workflow: implement.file, inputs: { ticket: "TK-150", test: "pnpm test" } });
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-new"));
});

test("Start leaves out an input left blank, and checks no required input itself", async () => {
  const user = userEvent.setup();
  const pane = await details(implement);
  await user.clear(field(pane, "test"));
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, workflow: implement.file, inputs: {} });
});

test("a refused start shows its error as a toast and stays on the workflow", async () => {
  const user = userEvent.setup();
  const pane = await details(implement);
  const err = "The input ticket is required.";
  refusePosts(err);
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await screen.findByText(err)).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(`/workflows/${implement.name}`);
  await waitFor(() => expect(pane.getByRole("button", { name: "Start" })).toBeEnabled());
});

test("a user workflow's Start picks a project, the first of GET /projects at first, and posts the picked dir", async () => {
  const user = userEvent.setup();
  const pane = await details(triage);
  expect(pane.getByText("in the project you pick")).toBeInTheDocument();
  const project = await pane.findByRole("combobox", { name: "Project" });
  await waitFor(() => expect(project).toHaveTextContent(billing.name));
  await pick(user, pane, "Project", web.name);
  expect(pane.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  await user.type(field(pane, "team"), "ENG");
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, workflow: triage.file, inputs: { team: "ENG" } });
});

test("a user workflow's Start leaves out a project whose folder is gone, and picks the first that is there (decision 112)", async () => {
  const user = userEvent.setup();
  const marked = projects.map((project) => (project === billing ? { ...project, gone: true as const } : project));
  const pane = await details(triage, { ...catalogWorld(), projects: marked });
  const project = await pane.findByRole("combobox", { name: "Project" });
  await waitFor(() => expect(project).toHaveTextContent(web.name));
  await user.click(project);
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([web.name, sousProject.name]);
  await user.keyboard("{Escape}");
  await user.click(pane.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, workflow: triage.file, inputs: {} });
});

test("a user workflow whose projects are all gone says so in place of No project has a run yet, disables Start and links to Start a run (decision 112)", async () => {
  const user = userEvent.setup();
  const marked = projects.map((project) => ({ ...project, gone: true as const }));
  const pane = await details(triage, { ...catalogWorld(), projects: marked });
  expect(await pane.findByText(/^The folder of every project is gone\./)).toBeInTheDocument();
  expect(pane.queryByText(/No project has a run yet\./)).toBeNull();
  const link = pane.getByRole("link", { name: "Start it in a folder" });
  expect(link).toHaveAttribute("href", "/start?size=workflow&workflow=triage");
  const start = pane.getByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  await user.click(start);
  expect(acts()).toEqual([]);
});

test("a user workflow with no project yet disables Start and links to Start a run with the workflow", async () => {
  const user = userEvent.setup();
  const pane = await details(triage, { ...catalogWorld(), projects: [] });
  expect(await pane.findByText(/No project has a run yet\./)).toBeInTheDocument();
  const link = pane.getByRole("link", { name: "Start it in a folder" });
  expect(link).toHaveAttribute("href", "/start?size=workflow&workflow=triage");
  const start = pane.getByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  await user.click(start);
  expect(acts()).toEqual([]);
});

test("a project's workflow never offers a project, and has no link to Start a run", async () => {
  const pane = await details(release, { ...catalogWorld(), projects: [] });
  expect(pane.queryByRole("combobox", { name: "Project" })).toBeNull();
  expect(pane.queryByText(/No project has a run yet\./)).toBeNull();
  expect(pane.getByText(`in ${web.name}`)).toBeInTheDocument();
  expect(pane.getByRole("button", { name: "Start" })).toBeEnabled();
});

test("each Start input is E's field stack: its label, then its input, and no hint line", async () => {
  const pane = await details(implement);
  const form = pane.getByRole("heading", { level: 2, name: "Start" }).closest("form") as HTMLElement;
  const inputs = implement.inputs.map((input) => field(pane, input.name));
  expect(inputs).toHaveLength(2);
  for (const [at, input] of inputs.entries()) {
    const stack = input.parentElement as HTMLElement;
    expect(stack.className).toBe("field stack");
    expect([...stack.children].map((child) => child.tagName)).toEqual(["LABEL", "INPUT"]);
    expect(stack.querySelector("label")).toHaveAttribute("for", input.id);
    expect(input).toHaveAttribute("placeholder", implement.inputs[at]?.description);
  }
  expect(form.querySelectorAll(".hint")).toHaveLength(0);
  for (const input of implement.inputs) expect(within(form).queryByText(input.description as string)).toBeNull();
});

test("triage's sous check lists its warning", async () => {
  const pane = await details(triage);
  const check = section(pane, "sous check");
  expect([...check.querySelectorAll(".check-line")].map((line) => line.textContent)).toEqual(triage.warnings);
  expect(check).toHaveTextContent("the agent triager has no file");
});

test("a workflow with no problems and no warnings has no sous check section", async () => {
  const pane = await details(implement);
  expect(pane.queryByRole("heading", { level: 2, name: "sous check" })).toBeNull();
});

test("a workflow with problems lists each under sous check, then each warning", async () => {
  const problems = ["the step review exits to write, which is not a step", "no step is the first"];
  const broken = await details({ ...release, steps: [], problems, warnings: ["the agent writer has no model"] });
  const check = section(broken, "sous check");
  expect([...check.querySelectorAll(".check-line")].map((line) => line.textContent)).toEqual([...problems, "the agent writer has no model"]);
  for (const line of check.querySelectorAll(".check-line")) expect(line.querySelector("svg")).not.toBeNull();
});

test("a workflow with no runs says No runs yet", async () => {
  const pane = await details(release);
  const runs = section(pane, /^Last runs/);
  expect(runs.querySelector("h2 .n")).toHaveTextContent("0");
  expect(runs).toHaveTextContent("No runs yet.");
  expect(within(runs).queryAllByRole("link")).toHaveLength(0);
});

/** E's ago of whole minutes, as app.js:11 writes it: just now, 34m ago, 6h ago, 2d ago. */
const eAgo = (m: number) => (m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`);

/** A row of GET /runs of `workflow` in `project`, or of a plain session when `workflow` is undefined. */
const rowIn = (id: string, title: string, status: RunRow["status"], project: string, workflow?: string, endedAt?: string): RunRow => ({
  ...runRow(id, title, status),
  project,
  ...(workflow ? { workflow } : {}),
  ...(endedAt ? { endedAt } : {}),
});

/** GET /runs: implement-ticket in billing-api twice and in web once, triage in both, and a plain session. */
const RUNS: RunRow[] = [
  rowIn("r-a1b2", "Implement TK-142", "done", billing.dir, "implement-ticket", "2026-12-05T11:04:00.000Z"),
  rowIn("r-c3d4", "Implement TK-150", "running", billing.dir, "implement-ticket"),
  rowIn("r-e5f6", "Implement WEB-9", "failed", web.dir, "implement-ticket", "2026-12-05T10:00:00.000Z"),
  rowIn("r-g7h8", "Triage ENG", "done", billing.dir, "triage", "2026-12-04T08:00:00.000Z"),
  rowIn("r-i9j0", "Triage WEB", "stopped", web.dir, "triage", "2026-12-05T11:29:40.000Z"),
  rowIn("r-k1l2", "Fix the failing date test", "done", billing.dir),
];

/** The links of Last runs, after the count in its h2 is `count`. */
async function lastRuns(pane: Pane, count: number) {
  const runs = section(pane, /^Last runs/);
  await waitFor(() => expect(runs.querySelector("h2 .n")).toHaveTextContent(String(count)));
  expect(runs).not.toHaveTextContent("No runs yet.");
  return within(runs).getAllByRole("link");
}

/** Checks that each link of `links` goes to its run of `runs`, with its icon, title and E's ago of its end, else of its start. */
function expectRows(links: HTMLElement[], runs: RunRow[]) {
  expect(links).toHaveLength(runs.length);
  runs.forEach((run, at) => {
    const link = links[at] as HTMLElement;
    expect(link).toHaveAttribute("href", router.buildLocation({ to: "/runs/$id", params: { id: run.id } }).href);
    expect(link.querySelector(".t")).toHaveTextContent(run.title);
    const minutes = Math.floor((Date.now() - Date.parse(run.endedAt ?? run.createdAt)) / 60_000);
    expect(link.querySelector(".r")?.textContent).toBe(eAgo(minutes));
    expect(link.querySelector("svg")).not.toBeNull();
  });
}

test("a project's workflow lists its runs in that project only, each with its icon, title and age, as E's ago says it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T11:30:00.000Z"));
  const pane = await details(implement, catalogWorld(RUNS));
  const links = await lastRuns(pane, 2);
  expectRows(links, RUNS.slice(0, 2));
  expect(links.map((link) => link.querySelector(".r")?.textContent)).toEqual(["26m ago", "2h ago"]);
});

test("a user's workflow lists its runs in every project", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T11:30:00.000Z"));
  const pane = await details(triage, catalogWorld(RUNS));
  const links = await lastRuns(pane, 2);
  expectRows(links, RUNS.slice(3, 5));
  expect(links.map((link) => link.querySelector(".r")?.textContent)).toEqual(["1d ago", "just now"]);
});

test("the source file is the workflow's path, its home part as ~, with a button that copies the whole path", async () => {
  const user = userEvent.setup();
  const pane = await details(triage);
  const source = section(pane, "Source file");
  await waitFor(() => expect(source.querySelector("code")).toHaveTextContent("~/.sous/workflows/triage.md"));
  // The file's text follows the path. jsdom misreads a "+" and ">" selector, so the test walks the tree.
  const box = source.querySelector(".check-line")?.nextElementSibling;
  expect(box).toHaveClass("box");
  expect(box?.firstElementChild?.matches("pre.code")).toBe(true);
  await user.click(within(source).getByRole("button", { name: "Copy the path" }));
  expect(await navigator.clipboard.readText()).toBe(triage.file);
  expect(await screen.findByText("Path copied")).toBeInTheDocument();
});

test("a project's workflow shows its whole path, which is not under the home folder", async () => {
  const pane = await details(implement);
  const source = section(pane, "Source file");
  expect(source.querySelector("code")).toHaveTextContent(implement.file);
});

test("the source file numbers its lines from 1", async () => {
  const pane = await details(implement);
  expect(pane.getByRole("heading", { level: 2, name: "Source file" })).toBeInTheDocument();
  const code = document.querySelector("pre.code");
  if (!(code instanceof HTMLElement)) throw new Error("no pre.code");
  expect(code).toHaveAttribute("tabindex", "0");
  const numbers = [...code.querySelectorAll(".ln")].map((ln) => ln.textContent);
  const lines = implement.source.replace(/\n$/, "").split("\n");
  expect(lines.length).toBeGreaterThan(5);
  expect(numbers[0]).toBe("1");
  expect(numbers).toEqual(lines.map((_, at) => String(at + 1)));
  expect(code.textContent).toBe(lines.map((line, at) => `${at + 1}${line}`).join("\n"));
});

/** Renders the whole workflow page of `view`, as the router does. */
async function page(view: WorkflowView) {
  await renderAt(<WorkflowPage name={view.name} project={placeOf(view)} />, pageOf(view), catalogWorld());
  await screen.findByRole("heading", { level: 1, name: view.name });
}

const runview = () => document.getElementById("runview") as HTMLElement;

test("at 760 wide the Steps and Details tabs show, and Details hides the canvas", async () => {
  windowOf(760);
  const user = userEvent.setup();
  await page(implement);
  const tabs = screen.getByRole("tablist");
  expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Steps", "Details"]);
  expect(runview()).toHaveClass("tab-team");
  expect(within(tabs).getByRole("tab", { name: "Steps" })).toHaveAttribute("aria-selected", "true");

  await user.click(within(tabs).getByRole("tab", { name: "Details" }));
  expect(runview()).toHaveClass("tab-thread");
  expect(runview()).not.toHaveClass("tab-team");
  expect(within(tabs).getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("complementary", { name: "Workflow details" })).toBeInTheDocument();

  await user.click(within(tabs).getByRole("tab", { name: "Steps" }));
  expect(runview()).toHaveClass("tab-team");
});

test("at 1440 wide there is no tablist, and the details pane sits beside the canvas", async () => {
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
