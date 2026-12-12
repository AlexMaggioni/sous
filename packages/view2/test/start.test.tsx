import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentRow, Avatar, Home, StartRequest, WorkflowRow, WorkflowView } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { openAt, posts, refusePosts, type Serves } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// sous serve started in billing-api, so it is `here`, and web is a project a run used. The catalog
// has a user agent, an agent of each project, a workflow of web and a user workflow.

const billing = { name: "billing-api", dir: "/work/billing-api" };
const web = { name: "web", dir: "/work/web" };
const home: Home = { version: "0.9.0", here: billing, projects: [billing, web], runs: [], userHome: "/home/me", schedules: [], service: false };

const avatar: Avatar = { shape: "circle", color: "sage", picked: { shape: true, color: true } };
const agent = (name: string, project?: typeof web): AgentRow => ({
  name,
  program: "claude",
  file: `${project?.dir ?? "/home/.claude"}/agents/${name}.md`,
  ...(project ? { project } : {}),
  avatar,
  usedBy: [],
});
const agents: AgentRow[] = [agent("implementer"), agent("reviewer", billing), agent("designer", web)];

const implementTicket: WorkflowRow = {
  name: "implement-ticket",
  file: "/work/web/.sous/workflows/implement-ticket.yaml",
  project: web,
  description: "Implement a Linear ticket and get it reviewed",
  members: [],
  problems: [],
  warnings: [],
};
const releaseNotes: WorkflowRow = {
  name: "release-notes",
  file: "/home/.sous/workflows/release-notes.yaml",
  description: "Write the release notes since the last tag",
  members: [],
  problems: [],
  warnings: [],
};
const view = (row: WorkflowRow, inputs: WorkflowView["inputs"]): WorkflowView => ({
  ...row,
  members: [],
  inputs,
  place: "worktree",
  copy: [],
  brief: "",
  runs: [],
  source: "",
});

const catalog: Serves["gets"] = {
  "/api/agents": agents,
  "/api/workflows": [implementTicket, releaseNotes],
  [`/api/workflows/implement-ticket?project=${encodeURIComponent(web.dir)}`]: view(implementTicket, [
    { name: "ticket", required: true, description: "The Linear ticket id" },
    { name: "base", required: false, default: "main", description: "The branch to start from" },
  ]),
  [`/api/workflows/release-notes?project=${encodeURIComponent(billing.dir)}`]: view(releaseNotes, []),
};

/** The main area of /start opened at `search`, once it shows its h1. */
async function start(search = "", serves: Serves = {}) {
  openAt(`/start${search}`, home, { gets: catalog, ...serves });
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: "Start a run" });
  return within(main);
}

/** Picks `option` in the Base UI select named `name`. */
async function pick(user: UserEvent, main: ReturnType<typeof within>, name: string, option: string) {
  await user.click(main.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

/** The one POST the page sent, which must be to /runs as JSON. */
async function started(): Promise<StartRequest> {
  await waitFor(() => expect(posts).toHaveLength(1));
  const [post] = posts;
  expect(post?.path).toBe("/runs");
  expect(post?.contentType).toBe("application/json");
  return post?.body as StartRequest;
}

test("the project defaults to here, the folder sous serve started in, with the worktree hint", async () => {
  const main = await start();
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("billing-api");
  expect(main.getByText(/In a new worktree, the run works on a branch/)).toHaveTextContent(
    "In a new worktree, the run works on a branch sous/<run> of its own. In this folder, it works on the branch the project has checked out.",
  );
});

test("One session posts its prompt and the agent picked, in here", async () => {
  const user = userEvent.setup();
  const main = await start();
  await user.click(main.getByRole("button", { name: "One session" }));
  expect(main.getByText("One agent session from a prompt. Its page shows the session and its thread, no graph.")).toBeInTheDocument();
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the failing date test.");
  await pick(user, main, "Agent", "implementer");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: billing.dir, size: "session", prompt: "Fix the failing date test.", agent: "implementer" });
});

test("A team of agents posts the agents in the order added and the brief, from the user's and the project's agents", async () => {
  const user = userEvent.setup();
  const main = await start();
  await user.click(main.getByRole("button", { name: "A team of agents" }));
  expect(main.getByText("An ad hoc team from agent names, a chain. Its page shows the team graph.")).toBeInTheDocument();

  await user.click(main.getByRole("combobox", { name: "Add an agent" }));
  const offered = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(offered).toEqual(["implementer", "reviewer"]);
  await user.click(screen.getByRole("option", { name: "reviewer" }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  await pick(user, main, "Add an agent", "implementer");

  await user.type(main.getByRole("textbox", { name: "Brief" }), "Retry failed webhooks with backoff.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({
    project: billing.dir,
    size: "team",
    agents: ["reviewer", "implementer"],
    brief: "Retry failed webhooks with backoff.",
  });
});

test("?size=workflow&workflow=implement-ticket&project=<dir> fills the form, and Start posts the workflow with its inputs", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(web.dir)}`);
  expect(main.getByRole("button", { name: "A workflow" })).toHaveAttribute("aria-pressed", "true");
  expect(main.getByText("A saved workflow file: a team with routes, gate commands and inputs.")).toBeInTheDocument();
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("web");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(await main.findByText(/Implement a Linear ticket and get it reviewed/)).toBeInTheDocument();

  const ticket = await main.findByRole("textbox", { name: /ticket/ });
  expect(ticket).toHaveAttribute("placeholder", "The Linear ticket id");
  expect(main.getByRole("textbox", { name: /base/ })).toHaveValue("main");
  await user.type(ticket, "TK-142");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, size: "workflow", workflow: "implement-ticket", inputs: { ticket: "TK-142", base: "main" } });
});

test("a 2xx opens the page of the run the answer names", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session", { run: "r-3f9a" });
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Retry failed webhooks with backoff.");
  await user.click(main.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-3f9a"));
  expect(await screen.findByRole("heading", { level: 1, name: runs["r-3f9a"]?.title })).toBeInTheDocument();
});

test("a 4xx shows its message as a toast and stays on Start", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  const err = "The project is not a project's folder.";
  refusePosts(err);
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Fix the failing date test.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await screen.findByText(err)).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/start");
});

test("a workflow name in both the user's folder and the project is listed once, and the project's wins", async () => {
  const user = userEvent.setup();
  const { project: _web, ...shared } = implementTicket;
  const mine: WorkflowRow = { ...shared, file: "/home/.sous/workflows/implement-ticket.yaml", description: "My own way to do a ticket" };
  const main = await start(`?size=workflow&project=${encodeURIComponent(web.dir)}`, {
    gets: { ...catalog, "/api/workflows": [mine, implementTicket, releaseNotes] },
  });
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  expect(await main.findByText(/Implement a Linear ticket and get it reviewed/)).toBeInTheDocument();
  expect(main.queryByText(/My own way to do a ticket/)).toBeNull();
  const team = main.getByRole("link", { name: "See its team" });
  expect(decodeURIComponent(team.getAttribute("href") ?? "")).toBe(`/workflows/implement-ticket?project=${web.dir}`);

  await user.click(main.getByRole("combobox", { name: "Workflow" }));
  const offered = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(offered).toEqual(["implement-ticket", "release-notes"]);
});

test("a user's workflow links to its page with ?project=~", async () => {
  const main = await start("?size=workflow&workflow=release-notes");
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("release-notes"));
  expect(main.getByRole("link", { name: "See its team" })).toHaveAttribute("href", "/workflows/release-notes?project=~");
});

test("A team with no agent picked focuses Add an agent and posts nothing", async () => {
  const user = userEvent.setup();
  const main = await start("?size=team");
  await user.type(main.getByRole("textbox", { name: "Brief" }), "Retry failed webhooks with backoff.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(main.getByRole("combobox", { name: "Add an agent" })).toHaveFocus();
  expect(posts).toEqual([]);
});

test("Start in a workflow stays disabled until the picked workflow's inputs have loaded", async () => {
  const user = userEvent.setup();
  const specPath = `/api/workflows/implement-ticket?project=${encodeURIComponent(web.dir)}`;
  openAt(`/start?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(web.dir)}`, home, { gets: catalog });
  // sous serve holds its answer for the workflow's inputs until the test lets it go.
  let letGo = () => {};
  const held = new Promise<void>((done) => {
    letGo = done;
  });
  const served = vi.mocked(fetch).getMockImplementation();
  if (!served) throw new Error("openAt stubs fetch");
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === specPath) await held;
    return served(input, init);
  });
  const main = within(await screen.findByRole("main"));
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === specPath)).toBe(true));
  const button = main.getByRole("button", { name: "Start" });
  expect(button).toBeDisabled();
  await user.click(button);
  expect(posts).toEqual([]);

  letGo();
  const ticket = await main.findByRole("textbox", { name: /ticket/ });
  await waitFor(() => expect(main.getByRole("button", { name: "Start" })).toBeEnabled());
  await user.type(ticket, "TK-142");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, size: "workflow", workflow: "implement-ticket", inputs: { ticket: "TK-142", base: "main" } });
});

test("a team's chip takes the avatar of the agent resolveAgent runs: the project's before the user's", async () => {
  const user = userEvent.setup();
  const mine: Avatar = { shape: "hex", color: "rose", picked: { shape: true, color: true } };
  const theirs: Avatar = { shape: "drop", color: "teal", picked: { shape: true, color: true } };
  const main = await start("?size=team", {
    gets: { ...catalog, "/api/agents": [{ ...agent("implementer"), avatar: mine }, { ...agent("implementer", billing), avatar: theirs }] },
  });
  await pick(user, main, "Add an agent", "implementer");
  const chip = main.getByText("implementer", { selector: ".chip" });
  const drawn = chip.querySelector("svg.av");
  const { container } = render(<AvatarSvg spec={theirs} letter="I" size={18} />);
  const expected = container.firstElementChild as Element;
  container.remove();
  expect(drawn?.isEqualNode(expected), drawn?.outerHTML).toBe(true);
});

test("A team with no agent in the project or the user's folder shows a toast and posts nothing", async () => {
  const user = userEvent.setup();
  const main = await start("?size=team", { gets: { ...catalog, "/api/agents": [agent("designer", web)] } });
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === "/api/agents")).toBe(true));
  await user.type(main.getByRole("textbox", { name: "Brief" }), "Retry failed webhooks with backoff.");
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("No agents found. Add one to .claude/agents.")).toBeInTheDocument();
  expect(posts).toEqual([]);
});

test("switching the project changes the agents a team can add", async () => {
  const user = userEvent.setup();
  const main = await start("?size=team");
  /** The agents Add an agent offers now. */
  const offered = async () => {
    await user.click(main.getByRole("combobox", { name: "Add an agent" }));
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    return names;
  };
  await waitFor(() => expect(main.getByRole("combobox", { name: "Add an agent" })).toBeEnabled());
  expect(await offered()).toEqual(["implementer", "reviewer"]);
  await pick(user, main, "Project", "web");
  expect(main.getByRole("combobox", { name: "Project" })).toHaveTextContent("web");
  expect(await offered()).toEqual(["implementer", "designer"]);
});

test("a team's chip takes a Claude agent before a Codex one, as resolveAgent checks every Claude folder first", async () => {
  const user = userEvent.setup();
  const claude: Avatar = { shape: "hex", color: "rose", picked: { shape: true, color: true } };
  const codex: Avatar = { shape: "drop", color: "teal", picked: { shape: true, color: true } };
  const projectCodex: AgentRow = { ...agent("implementer", billing), program: "codex", file: `${billing.dir}/.codex/agents/implementer.toml`, avatar: codex };
  const main = await start("?size=team", {
    gets: { ...catalog, "/api/agents": [projectCodex, { ...agent("implementer"), avatar: claude }] },
  });
  await pick(user, main, "Add an agent", "implementer");
  const chip = main.getByText("implementer", { selector: ".chip" });
  const drawn = chip.querySelector("svg.av");
  const { container } = render(<AvatarSvg spec={claude} letter="I" size={18} />);
  const expected = container.firstElementChild as Element;
  container.remove();
  expect(drawn?.isEqualNode(expected), drawn?.outerHTML).toBe(true);
});

test("when the workflow's inputs fail to load, Start is enabled and posts the workflow with no inputs", async () => {
  const user = userEvent.setup();
  const { [`/api/workflows/implement-ticket?project=${encodeURIComponent(web.dir)}`]: _spec, ...withoutSpec } = catalog;
  const main = await start(`?size=workflow&workflow=implement-ticket&project=${encodeURIComponent(web.dir)}`, { gets: withoutSpec });
  await waitFor(() => expect(main.getByRole("combobox", { name: "Workflow" })).toHaveTextContent("implement-ticket"));
  await waitFor(() => expect(main.getByRole("button", { name: "Start" })).toBeEnabled());
  await user.click(main.getByRole("button", { name: "Start" }));
  expect(await started()).toEqual({ project: web.dir, size: "workflow", workflow: "implement-ticket", inputs: {} });
});
