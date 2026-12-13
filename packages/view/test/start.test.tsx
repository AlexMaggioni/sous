import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Catalog, StartRequest, WorkflowRow } from "@sous-run/sdk";
import { router } from "../src/router.tsx";
import { acts, fetched, openAt, refusePosts, runRow, type Serves, type World } from "./helpers/app.tsx";
import { billing, catalogWorld, projects, sousProject, web } from "./helpers/catalog.ts";
import { runViews } from "./helpers/run-views.ts";

// Start (design 10.4): a workflow with its inputs, or one session from a prompt with an optional
// agent, in a project of GET /projects or another folder, with the place and hands-off, posted to
// POST /runs. The projects are E's billing-api, web and sous, billing-api first. GET /catalog of a
// project lists its own things and the user's: billing-api has implement-ticket and the user's
// triage, and web has release-notes, triage and its own agent writer. A project whose folder is gone
// says so under Project (decision 103). One that GET /projects marks gone is not asked for its
// catalog, and Start's first pick skips it (decision 112).

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const PLACE_HINT =
  "In a new worktree, the run works on a branch sous/<run> of its own. In this folder, it works on the branch the project has checked out. With neither picked, the workflow's place line decides, else a new worktree when the folder has a git commit.";

/** The main area of /start opened at `search`, once it shows its h1. */
async function start(search = "", world: World = catalogWorld(), serves: Serves = {}) {
  openAt(`/start${search}`, world, serves);
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: "Start a run" });
  return within(main);
}

type Main = Awaited<ReturnType<typeof start>>;

/** Picks `option` in the Base UI select named `name`. */
async function pick(user: UserEvent, main: Main, name: string, option: string) {
  await user.click(main.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

/** The options the select named `name` offers now, after which it closes again. */
async function offered(user: UserEvent, main: Main, name: string) {
  await user.click(main.getByRole("combobox", { name }));
  const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  return names;
}

/** The body of the one act the page sent, which must be a POST to /api/v1/runs. */
async function started(): Promise<StartRequest> {
  await waitFor(() => expect(acts()).toHaveLength(1));
  const [post] = acts();
  expect(post?.method).toBe("POST");
  expect(post?.path).toBe("/api/v1/runs");
  return post?.body as StartRequest;
}

/** The toggle `name` of the place group, Where it works. */
const placeToggle = (main: Main, name: string) => within(main.getByRole("group", { name: "Where it works" })).getByRole("button", { name });

test("the project defaults to the first of GET /projects, the sizes are a workflow or one session, and no place is picked", async () => {
  const main = await start();
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(billing.name);
  const sizes = within(main.getByRole("group", { name: "Size" })).getAllByRole("button");
  expect(sizes.map((button) => button.textContent)).toEqual(["One session", "A workflow"]);
  expect(main.getByRole("button", { name: "A workflow" })).toHaveAttribute("aria-pressed", "true");
  expect(main.queryByText(/team/i)).toBeNull();
  expect(placeToggle(main, "A new worktree")).toHaveAttribute("aria-pressed", "false");
  expect(placeToggle(main, "This folder")).toHaveAttribute("aria-pressed", "false");
  expect(main.getByText(/In a new worktree, the run works on a branch/)).toHaveTextContent(PLACE_HINT);
});

test("Start picks the project of the newest run first, as GET /projects lists it", async () => {
  const older = { ...runRow("r-old", "Older", "done"), project: billing.dir, createdAt: "2026-12-04T09:00:00.000Z" };
  const newest = { ...runRow("r-new", "Newest", "done"), project: web.dir, createdAt: "2026-12-05T09:00:00.000Z" };
  // The server lists the projects of its runs, the newest run's first.
  const { projects: _projects, ...world } = catalogWorld([newest, older]);
  const main = await start("?size=session", world);
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  const user = userEvent.setup();
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the footer.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, prompt: "Fix the footer." });
});

test("Start whose newest run's project is gone opens on the next project that is there, and still offers the gone one, which says so (decision 112)", async () => {
  const user = userEvent.setup();
  const marked = projects.map((project) => (project === billing ? { ...project, gone: true as const } : project));
  const main = await start("?size=workflow", { ...catalogWorld(), projects: marked, gone: [billing.dir] });
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`));
  expect(main.queryByText(/There is no folder at/)).toBeNull();
  expect(fetched).not.toContain(`/api/v1/catalog?project=${encodeURIComponent(billing.dir)}`);

  expect(await offered(user, main, "Project")).toEqual([billing.name, web.name, sousProject.name, "Another folder"]);
  await pick(user, main, "Project", billing.name);
  await main.findByText(`There is no folder at ${billing.dir}.`);
});

test("Start whose projects are all gone opens on Another folder, as with no project yet (decision 112)", async () => {
  const marked = projects.map((project) => ({ ...project, gone: true as const }));
  const main = await start("?size=session", { ...catalogWorld(), projects: marked, gone: projects.map((project) => project.dir) });
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("Another folder");
  expect(main.getByRole("textbox", { name: "Folder" })).toHaveValue("");
  expect(main.queryByText(/There is no folder at/)).toBeNull();
});

test("One session posts its prompt and the agent picked, in the project, with no place and no hands-off", async () => {
  const user = userEvent.setup();
  const main = await start();
  await user.click(main.getByRole("button", { name: "One session" }));
  expect(main.getByText("One agent session from a prompt. Its page shows the session and its transcript.")).toBeInTheDocument();
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the failing date test.");
  await pick(user, main, "Agent", "implementer");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, prompt: "Fix the failing date test.", agent: "implementer" });
});

test("One session with no agent picked posts no agent, and with no prompt it focuses Prompt and posts nothing", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  expect(main.getByRole("combobox", { name: "Agent" })).toHaveTextContent("None, a plain session");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(main.getByRole("textbox", { name: "Prompt" })).toHaveFocus();
  expect(acts()).toEqual([]);

  await user.type(main.getByRole("textbox", { name: "Prompt" }), "  Fix the failing date test.  ");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, prompt: "Fix the failing date test." });
});

// Each pass of the two waits for an agent opens the Agent select, reads its options and closes it
// again. A pass takes about 0.05 s on an idle machine. While the tests of four packages start at
// once, it took up to 0.7 s, and once over testing-library's 1 s. A wait whose bound ends before
// any pass is done fails with "Timed out in waitFor." and does not name the agent, so these two
// waits allow 5 s. The test opens the page once and a select five times, and took up to 4.8 s
// under that load. It allows 20 s, so a missing agent fails with its name before the test's limit.
test("the Agent select offers None, then the agents of the project's catalog, and a switch of project changes them", { timeout: 20_000 }, async () => {
  const passes = { timeout: 5_000 };
  const user = userEvent.setup();
  const main = await start("?size=session");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Agent" })).toBeEnabled());
  await waitFor(async () => expect(await offered(user, main, "Agent")).toContain("implementer"), passes);
  expect(await offered(user, main, "Agent")).toEqual(["None, a plain session", "implementer", "reviewer", "verifier", "codex-fixer"]);

  await pick(user, main, "Project", web.name);
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  expect(router.state.location.search).toMatchObject({ project: web.dir });
  await waitFor(async () => expect(await offered(user, main, "Agent")).toContain("writer"), passes);
  expect(await offered(user, main, "Agent")).toEqual(["None, a plain session", "implementer", "reviewer", "verifier", "writer", "codex-fixer"]);
});

test("?size=workflow&workflow=implement-ticket&project=<dir> fills the form, and Start posts the workflow by name with its inputs and their defaults", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(billing.dir)}`);
  expect(main.getByRole("button", { name: "A workflow" })).toHaveAttribute("aria-pressed", "true");
  expect(main.getByText("A saved workflow file: its steps, the exits between them and its inputs.")).toBeInTheDocument();
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(billing.name);
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(main.getByText(/Implement a ticket until its tests pass and a reviewer approves, verify it, and commit\./)).toBeInTheDocument();

  const ticket = main.getByRole("textbox", { name: /^ticket\b/ });
  expect(ticket).toHaveAttribute("placeholder", "The ticket id or its text");
  expect(ticket.closest(".field")).toHaveTextContent("required");
  const tests = main.getByRole("textbox", { name: /^test\b/ });
  expect(tests).toHaveValue("pnpm test");
  expect(tests.closest(".field")).not.toHaveTextContent("required");
  await user.type(ticket, "TK-142");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, workflow: "implement-ticket", inputs: { ticket: "TK-142", test: "pnpm test" } });
});

test("a blank required input takes the focus and nothing posts", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(billing.dir)}`);
  const ticket = await main.findByRole("textbox", { name: /^ticket\b/ });
  await user.type(ticket, "   ");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(ticket).toHaveFocus();
  expect(acts()).toEqual([]);
});

test("a cleared default is left out of the inputs", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(billing.dir)}`);
  await user.type(await main.findByRole("textbox", { name: /^ticket\b/ }), "TK-142");
  await user.clear(main.getByRole("textbox", { name: /^test\b/ }));
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, workflow: "implement-ticket", inputs: { ticket: "TK-142" } });
});

test("the Workflow select offers the project's own workflows and the user's, and a switch of project changes them", async () => {
  const user = userEvent.setup();
  const main = await start("?size=workflow");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(await offered(user, main, "Workflow")).toEqual(["implement-ticket", "triage"]);

  await pick(user, main, "Project", web.name);
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("release-notes"));
  expect(await offered(user, main, "Workflow")).toEqual(["release-notes", "triage"]);
});

test("See its steps links to a project's workflow with its dir, and to a user's workflow with ?project=~", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=workflow&project=${encodeURIComponent(web.dir)}`);
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("release-notes"));
  const own = main.getByRole("link", { name: "See its steps" });
  expect(decodeURIComponent(own.getAttribute("href") ?? "")).toBe(`/workflows/release-notes?project=${web.dir}`);

  await pick(user, main, "Workflow", "triage");
  expect(router.state.location.search).toMatchObject({ workflow: "triage" });
  expect(main.getByRole("link", { name: "See its steps" })).toHaveAttribute("href", "/workflows/triage?project=~");
});

test("a project with no workflow says so, and Start shows a toast and posts nothing", async () => {
  const user = userEvent.setup();
  const main = await start("?size=workflow", { projects: [billing] });
  expect(await main.findByText("No workflow in this project or in your workflows folder.")).toBeInTheDocument();
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("There is no workflow to start here.")).toBeInTheDocument();
  expect(acts()).toEqual([]);
});

test("the place is sent only when picked: This folder, A new worktree, and a second click unpicks it", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  const err = "The project is not a project's folder.";
  refusePosts(err);
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Tidy the notes.");
  const startButton = main.getByRole("button", { name: "Start" });
  /** Starts once, and returns the body the page posted. */
  const send = async () => {
    const before = acts().length;
    await user.click(startButton);
    await waitFor(() => expect(acts()).toHaveLength(before + 1));
    await waitFor(() => expect(startButton).toBeEnabled());
    return acts().at(-1)?.body;
  };

  expect(await send()).toEqual({ project: billing.dir, prompt: "Tidy the notes." });

  await user.click(placeToggle(main, "This folder"));
  expect(placeToggle(main, "This folder")).toHaveAttribute("aria-pressed", "true");
  expect(await send()).toEqual({ project: billing.dir, place: "folder", prompt: "Tidy the notes." });

  await user.click(placeToggle(main, "A new worktree"));
  expect(placeToggle(main, "A new worktree")).toHaveAttribute("aria-pressed", "true");
  expect(placeToggle(main, "This folder")).toHaveAttribute("aria-pressed", "false");
  expect(await send()).toEqual({ project: billing.dir, place: "worktree", prompt: "Tidy the notes." });

  await user.click(placeToggle(main, "A new worktree"));
  expect(placeToggle(main, "A new worktree")).toHaveAttribute("aria-pressed", "false");
  expect(await send()).toEqual({ project: billing.dir, prompt: "Tidy the notes." });
  expect(router.state.location.pathname).toBe("/start");
});

test("Hands-off is off at first, and checked it sends handsOff: true", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  const box = main.getByRole("checkbox", { name: "Hands-off" });
  expect(box).not.toBeChecked();
  expect(main.getByText("Nobody answers questions in this run: each step that asks hears that nobody is available, and decides itself.")).toBeInTheDocument();
  await user.click(box);
  expect(box).toBeChecked();
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the failing date test.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, handsOff: true, prompt: "Fix the failing date test." });
});

test("Another folder takes a typed path and the user's workflows, and with no path Start focuses Folder", async () => {
  const user = userEvent.setup();
  const main = await start("?size=workflow");
  expect(main.queryByRole("textbox", { name: "Folder" })).toBeNull();
  await pick(user, main, "Project", "Another folder");
  const folder = main.getByRole("textbox", { name: "Folder" });
  expect(folder).toHaveAttribute("placeholder", "/path/to/project");
  expect(main.getByText("The full path of the folder the run works in.")).toBeInTheDocument();
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("triage"));
  expect(await offered(user, main, "Workflow")).toEqual(["triage"]);
  await user.type(main.getByRole("textbox", { name: /^team\b/ }), "ENG");

  await user.click(main.getByRole("button", { name: "Start" }));
  expect(folder).toHaveFocus();
  expect(acts()).toEqual([]);

  await user.type(folder, "/work/new-thing");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: "/work/new-thing", workflow: "triage", inputs: { team: "ENG" } });
});

test("Another folder reads the catalog of the folder typed, so a fresh project's own workflow shows and starts", async () => {
  const user = userEvent.setup();
  const fresh = "/work/fresh";
  const world = catalogWorld();
  const users = world.catalogs?.[""] as Catalog;
  const own: WorkflowRow = { name: "deploy-preview", file: `${fresh}/.sous/workflows/deploy-preview.yaml`, description: "Deploy a preview", inputs: [], problems: 0, warnings: 0 };
  world.catalogs = { ...world.catalogs, [fresh]: { ...users, workflows: [own, ...users.workflows] } };
  const main = await start("?size=workflow", world);
  await pick(user, main, "Project", "Another folder");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("triage"));
  await user.type(main.getByRole("textbox", { name: "Folder" }), fresh);
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(fresh)}`), { timeout: 2000 });
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("deploy-preview"));
  expect(await offered(user, main, "Workflow")).toEqual(["deploy-preview", "triage"]);
  const steps = main.getByRole("link", { name: "See its steps" });
  expect(steps).toHaveAttribute("href", `/workflows/deploy-preview?project=${encodeURIComponent(fresh)}`);

  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: fresh, workflow: "deploy-preview", inputs: {} });
});

test("Another folder that is not there says so under Folder, and a folder that is there does not (decision 103)", async () => {
  const user = userEvent.setup();
  const gone = "/work/gone";
  const main = await start("?size=workflow", { ...catalogWorld(), gone: [gone] });
  await pick(user, main, "Project", "Another folder");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("triage"));
  expect(main.queryByText(/There is no folder at/)).toBeNull();

  const folder = main.getByRole("textbox", { name: "Folder" });
  await user.type(folder, gone);
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(gone)}`), { timeout: 2000 });
  const said = await main.findByText(`There is no folder at ${gone}.`);
  // It shows under the Folder field, with the field's hint.
  expect(said.closest(".field")).toBe(folder.closest(".field"));

  await user.clear(folder);
  await user.type(folder, "/work/fresh");
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent("/work/fresh")}`), { timeout: 2000 });
  await waitFor(() => expect(main.queryByText(/There is no folder at/)).toBeNull());
});

test("a project picked from the list whose folder is gone says so under Project, and Start toasts it and posts nothing (decision 103)", async () => {
  const user = userEvent.setup();
  const main = await start("?size=workflow", { ...catalogWorld(), gone: [web.dir] });
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(main.queryByText(/There is no folder at/)).toBeNull();

  await pick(user, main, "Project", web.name);
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`));
  const said = await main.findByText(`There is no folder at ${web.dir}.`);
  // It shows under the Project field, with the field's hint.
  expect(said.closest(".field")).toBe(main.getByRole("combobox", { name: "Project" }).closest(".field"));
  expect(said).toHaveClass("hint", "bad");

  await user.click(main.getByRole("button", { name: "Start" }));
  const toast = await waitFor(() => {
    const shown = document.querySelector(".toast");
    expect(shown).not.toBeNull();
    return shown as HTMLElement;
  });
  expect(toast).toHaveTextContent(`There is no folder at ${web.dir}.`);
  expect(screen.queryByText("There is no workflow to start here.")).toBeNull();
  expect(acts()).toEqual([]);

  // One session in that folder is refused the same way, before any post.
  await user.click(main.getByRole("button", { name: "One session" }));
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the footer.");
  await user.click(main.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(document.querySelectorAll(".toast")).toHaveLength(2));
  expect(acts()).toEqual([]);

  await pick(user, main, "Project", billing.name);
  await waitFor(() => expect(main.queryByText(/There is no folder at/)).toBeNull());
});

test("a project that GET /projects marks gone, picked from the list, says so under Project with no GET /catalog asked, and Start toasts it and posts nothing (decision 112)", async () => {
  const user = userEvent.setup();
  const marked = projects.map((project) => (project === web ? { ...project, gone: true as const } : project));
  const main = await start("?size=workflow", { ...catalogWorld(), projects: marked, gone: [web.dir] });
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(main.queryByText(/There is no folder at/)).toBeNull();

  await pick(user, main, "Project", web.name);
  const said = await main.findByText(`There is no folder at ${web.dir}.`);
  expect(said.closest(".field")).toBe(main.getByRole("combobox", { name: "Project" }).closest(".field"));
  expect(said).toHaveClass("hint", "bad");
  await user.click(main.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(document.querySelector(".toast")).toHaveTextContent(`There is no folder at ${web.dir}.`));
  expect(acts()).toEqual([]);
  expect(fetched).not.toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);

  await pick(user, main, "Project", billing.name);
  await waitFor(() => expect(main.queryByText(/There is no folder at/)).toBeNull());
});

test("once a gone project is picked, Start lists no workflows, not even the last project's own implement-ticket (decision 112)", async () => {
  const user = userEvent.setup();
  const marked = projects.map((project) => (project === web ? { ...project, gone: true as const } : project));
  const main = await start("?size=workflow", { ...catalogWorld(), projects: marked, gone: [web.dir] });
  const workflow = main.getByRole("combobox", { name: "Workflow" });
  await waitFor(() => expect(workflow).toHaveTextContent("implement-ticket"));
  expect(main.getByRole("textbox", { name: /^ticket\b/ })).toBeInTheDocument();

  await pick(user, main, "Project", web.name);
  await main.findByText(`There is no folder at ${web.dir}.`);
  expect(main.getByRole("combobox", { name: "Workflow" })).not.toHaveTextContent("implement-ticket");
  expect(main.getByRole("combobox", { name: "Workflow" })).not.toHaveTextContent("triage");
  expect(main.queryByRole("textbox", { name: /^ticket\b/ })).toBeNull();
  expect(main.queryByRole("link", { name: "See its steps" })).toBeNull();
});

test("Start opened with ?project of a project that GET /projects marks gone says so under Project and asks no GET /catalog of it (decision 112)", async () => {
  const marked = projects.map((project) => (project === web ? { ...project, gone: true as const } : project));
  const main = await start(`?size=workflow&project=${encodeURIComponent(web.dir)}`, { ...catalogWorld(), projects: marked, gone: [web.dir] });
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent(web.name);
  await main.findByText(`There is no folder at ${web.dir}.`);
  await waitFor(() => expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(billing.dir)}`));
  expect(fetched).not.toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);
});

test("Another folder that is not there makes Start toast it and post nothing, in place of saying there is no workflow (decision 103)", async () => {
  const user = userEvent.setup();
  const gone = "/work/gone";
  const main = await start("?size=workflow", { ...catalogWorld(), gone: [gone] });
  await pick(user, main, "Project", "Another folder");
  await user.type(main.getByRole("textbox", { name: "Folder" }), gone);
  await main.findByText(`There is no folder at ${gone}.`, {}, { timeout: 2000 });
  await user.click(main.getByRole("button", { name: "Start" }));
  const toast = await waitFor(() => {
    const shown = document.querySelector(".toast");
    expect(shown).not.toBeNull();
    return shown as HTMLElement;
  });
  expect(toast).toHaveTextContent(`There is no folder at ${gone}.`);
  expect(screen.queryByText("There is no workflow to start here.")).toBeNull();
  expect(acts()).toEqual([]);
});

test("with no project yet, Start opens on Another folder", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session", { projects: [] });
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("Another folder");
  await user.type(main.getByRole("textbox", { name: "Folder" }), "/work/first");
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Set up the project.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: "/work/first", prompt: "Set up the project." });
});

test("a ?project that names no known project opens on Another folder with that path", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=session&project=${encodeURIComponent("/work/notes")}`);
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("Another folder");
  expect(main.getByRole("textbox", { name: "Folder" })).toHaveValue("/work/notes");
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Tidy the notes.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: "/work/notes", prompt: "Tidy the notes." });
});

test("a 2xx opens the page of the run the answer names", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session", catalogWorld(), { run: "r-3f9a" });
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Retry failed webhooks with backoff.");
  await user.click(main.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-3f9a"));
  expect(await screen.findByRole("heading", { level: 1, name: runViews["r-3f9a"]?.title })).toBeInTheDocument();
});

test("a 400 shows its error as a toast and stays on Start", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  const err = "The project is not a project's folder.";
  refusePosts(err);
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the failing date test.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await screen.findByText(err)).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/start");
  await waitFor(() => expect(main.getByRole("button", { name: "Start" })).toBeEnabled());
});

test("Start in a workflow stays disabled until the project's catalog, with the workflow's inputs, has loaded", async () => {
  const user = userEvent.setup();
  const catalogPath = `/api/v1/catalog?project=${encodeURIComponent(billing.dir)}`;
  openAt(`/start?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(billing.dir)}`, catalogWorld());
  // The server holds its answer for the project's catalog until the test lets it go.
  let letGo = () => {};
  const held = new Promise<void>((done) => {
    letGo = done;
  });
  const served = vi.mocked(fetch).getMockImplementation();
  if (!served) throw new Error("openAt stubs fetch");
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === catalogPath) await held;
    return served(input, init);
  });
  const main = within(await screen.findByRole("main"));
  await main.findByRole("heading", { level: 1, name: "Start a run" });
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === catalogPath)).toBe(true));
  expect(main.queryByRole("textbox", { name: /^ticket\b/ })).toBeNull();
  expect(main.queryByText("No workflow in this project or in your workflows folder.")).toBeNull();
  const button = main.getByRole("button", { name: "Start" });
  expect(button).toBeDisabled();
  await user.click(button);
  expect(screen.queryByText("There is no workflow to start here.")).toBeNull();
  expect(acts()).toEqual([]);

  letGo();
  const ticket = await main.findByRole("textbox", { name: /^ticket\b/ });
  await waitFor(() => expect(main.getByRole("button", { name: "Start" })).toBeEnabled());
  await user.type(ticket, "TK-142");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, workflow: "implement-ticket", inputs: { ticket: "TK-142", test: "pnpm test" } });
});

test("each field of Start keeps E's field layout: its label beside its control, and a workflow's input with its hint", async () => {
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(billing.dir)}`);
  const ticket = await main.findByRole("textbox", { name: /^ticket\b/ });
  const field = ticket.parentElement as HTMLElement;
  expect(field.className).toBe("field");
  expect([...field.children].map((child) => child.tagName)).toEqual(["LABEL", "INPUT", "SPAN"]);
  expect(field.querySelector("label")).toHaveAttribute("for", ticket.id);
  expect(field.querySelector(".hint")).toHaveTextContent("The ticket id or its text");
});
