import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { RouteView, WorkflowMember, WorkflowView } from "../src/api/contract.ts";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogHome, detailPath, workflowViews } from "./helpers/catalog.ts";

// E's pageWorkflow head and canvas, and the workflow branch of E's popMember.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;
const triage = workflowViews.triage as WorkflowView;
const release = workflowViews["release-notes"] as WorkflowView;
const reviewer = agentViews.reviewer!;
const implementer = agentViews.implementer!;

/** setup, sous's built-in member of a workflow that works in a worktree. */
const setup: WorkflowMember = {
  member: "setup",
  agent: "setup",
  avatar: { shape: "circle", color: "stone", picked: { shape: true, color: true } },
  agentFile: false,
  fresh: false,
  setup: true,
  to: ["implementer"],
};

const plain = (from: string, to: string, run?: string): RouteView => ({
  from,
  to,
  ...(run ? { run } : {}),
  approval: false,
  next: false,
  taken: 0,
  failed: 0,
  last: false,
  failLast: false,
});

/**
 * implement-ticket with setup first, as E's team of it (teamOf r-7k2m) has it: setup hands to
 * implementer, and implementer's tests run "pnpm test".
 */
const withSetup: WorkflowView = {
  ...implement,
  members: [setup, ...implement.members],
  team: {
    ...implement.team!,
    members: ["setup", ...implement.team!.members],
    routes: [
      plain("setup", "implementer"),
      ...implement.team!.routes.map((r) => (r.from === "implementer" && r.to === "reviewer" ? { ...r, run: "pnpm test" } : r)),
    ],
  },
};

/** Renders the workflow page of `view`, read at its path with ?project, as the sidebar links it. */
async function show(view: WorkflowView) {
  const project = view.project ? view.project.dir : "~";
  const path = view.project ? detailPath("workflows", view.name, view.project) : `${detailPath("workflows", view.name)}?project=~`;
  const page = `/workflows/${encodeURIComponent(view.name)}?project=${view.project ? encodeURIComponent(project) : "~"}`;
  await renderAt(<WorkflowPage name={view.name} project={project} />, page, catalogHome, { gets: { [path]: view } });
  await screen.findByRole("heading", { level: 1, name: view.name });
}

/** The node of a member, as E marks it with data-member. */
function node(name: string): HTMLElement {
  const found = document.querySelector(`.node[data-member="${name}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no node for ${name}`);
  return found;
}

const meta = () => {
  const found = document.querySelector(".meta");
  if (!(found instanceof HTMLElement)) throw new Error("no .meta");
  return found;
};

test("implement-ticket's head has its name, a disabled Edit with its hint, its description, and the meta with sous check passed", async () => {
  const user = userEvent.setup();
  await show(implement);
  expect(screen.getByText(implement.description!)).toBeInTheDocument();
  const line = within(meta());
  expect(line.getByText(implement.file)).toBeInTheDocument();
  expect(meta()).toHaveTextContent(`Project ${billing.name}`);
  expect(meta()).toHaveTextContent("Works in a new worktree");
  expect(line.getByText("sous check passed")).toBeInTheDocument();

  const edit = screen.getByRole("button", { name: "Edit" });
  expect(edit).toHaveAttribute("aria-disabled", "true");
  for (let tab = 0; tab < 10 && document.activeElement !== edit; tab++) await user.tab();
  expect(edit).toHaveFocus();
  expect(await screen.findByText("Editing from the page comes later", {}, { timeout: 2000 })).toBeInTheDocument();
});

test("a user workflow's meta says Project any and works in the project folder", async () => {
  await show(triage);
  expect(meta()).toHaveTextContent("Project any");
  expect(meta()).toHaveTextContent("Works in the project folder");
});

test("the nodes carry E's sub lines, the route's command sits in .cmd, and no node has a run's state", async () => {
  await show(withSetup);
  await waitFor(() => expect(node("setup")).toHaveTextContent("built in, readies the worktree"));
  expect(node("setup")).toHaveClass("setup");
  expect(node("reviewer")).toHaveTextContent(`${reviewer.model}, ${reviewer.effort} effort`);
  expect(node("implementer")).toHaveTextContent(`${implementer.model}, ${implementer.effort} effort`);
  const commands = [...document.querySelectorAll(".elabel .cmd")].map((cmd) => cmd.textContent);
  expect(commands).toContain("pnpm test");
  expect(document.querySelectorAll(".node.working, .node.asking, .node.lit, .node.notstarted")).toHaveLength(0);
  expect(document.querySelectorAll(".cnt")).toHaveLength(0);
  expect(screen.getByText("Click a member to see its agent.")).toBeInTheDocument();
});

test("triage's triager has no agent file, and the meta counts its one warning", async () => {
  await show(triage);
  await waitFor(() => expect(node("triager")).toHaveTextContent("no agent file, a plain session"));
  expect(within(meta()).getByText("sous check has 1 warning")).toBeInTheDocument();
});

test("two warnings make the meta say has 2 warnings", async () => {
  await show({ ...triage, warnings: [...triage.warnings, "the agent triager names no model"] });
  expect(within(meta()).getByText("sous check has 2 warnings")).toBeInTheDocument();
});

test("a click on reviewer opens its card with the Agent link and Hands to, and Escape closes it back to the node", async () => {
  const user = userEvent.setup();
  await show(withSetup);
  await user.click(await waitFor(() => node("reviewer")));
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "reviewer" });
  expect(node("reviewer")).toHaveClass("sel");
  expect(within(card).getByText(reviewer.description!)).toBeInTheDocument();
  const agent = within(card).getByRole("link", { name: "reviewer" });
  const href = router.buildLocation({ to: "/agents/$name", params: { name: "reviewer" }, search: { project: billing.dir } }).href;
  expect(agent).toHaveAttribute("href", href);
  const rows = within(card);
  expect(rows.getByText("Model").nextElementSibling).toHaveTextContent(`${reviewer.model}, ${reviewer.effort} effort`);
  expect(rows.getByText("Session").nextElementSibling).toHaveTextContent("a fresh one each turn");
  expect(rows.getByText("Hands to").nextElementSibling).toHaveTextContent("implementer, verifier");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(node("reviewer")).toHaveFocus();
  expect(node("reviewer")).not.toHaveClass("sel");
});

test("Close closes the card and gives focus back to its node", async () => {
  const user = userEvent.setup();
  await show(withSetup);
  await user.click(await waitFor(() => node("verifier")));
  const card = await screen.findByRole("dialog");
  await user.click(within(card).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(node("verifier")).toHaveFocus();
});

test("the setup card has E's built-in text, Agent built in, and no Model", async () => {
  const user = userEvent.setup();
  await show(withSetup);
  await user.click(await waitFor(() => node("setup")));
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "setup" });
  expect(within(card).getByText("Built in. It readies the run's worktree: installs the packages and runs the tests once.")).toBeInTheDocument();
  expect(within(card).getByText("Agent").nextElementSibling).toHaveTextContent("built in");
  expect(within(card).queryByText("Model")).toBeNull();
  expect(within(card).getByText("Hands to").nextElementSibling).toHaveTextContent("implementer");
});

test("triager's card says it has no agent file, and Hands to names the person as you", async () => {
  const user = userEvent.setup();
  await show(triage);
  await user.click(await waitFor(() => node("triager")));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByText("No agent file. It runs as a plain session.")).toBeInTheDocument();
  expect(within(card).queryByRole("link")).toBeNull();
  expect(within(card).getByText("Hands to").nextElementSibling).toHaveTextContent("you, done");
});

test("a view with problems and no team draws no node and says sous check failed", async () => {
  const { team: _team, ...rest } = release;
  await show({ ...rest, problems: ["team.writer.to names nobody"] });
  expect(within(meta()).getByText("sous check failed")).toBeInTheDocument();
  expect(document.querySelector(".react-flow__node")).toBeNull();
  expect(document.querySelector("#canvas")).not.toBeNull();
});

test("a click on a route's label closes the open card, as E's click falls through to the canvas on a workflow", async () => {
  const user = userEvent.setup();
  await show(withSetup);
  await user.click(await waitFor(() => node("reviewer")));
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "reviewer" });

  const label = document.querySelector(".elabel");
  if (!(label instanceof HTMLElement)) throw new Error("no route label");
  await user.click(label);
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(node("reviewer")).not.toHaveClass("sel");
});

test("a plain-session member with a model set shows no Model row, as E shows Model only for an agent file", async () => {
  const user = userEvent.setup();
  const triager = triage.members[0];
  if (!triager) throw new Error("triage has no member");
  await show({ ...triage, members: [{ ...triager, model: "sonnet", effort: "low" }] });
  await user.click(await waitFor(() => node("triager")));
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "triager" });
  expect(within(card).getByText("Agent").nextElementSibling).toHaveTextContent("triager");
  expect(within(card).queryByText("Model")).toBeNull();
});

test("a user's workflow links its member's Agent row to the agent with ?project=~", async () => {
  const user = userEvent.setup();
  const { project: _project, ...rest } = withSetup;
  await show({ ...rest, file: "/home/me/.sous/workflows/implement-ticket.md" });
  await user.click(await waitFor(() => node("reviewer")));
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "reviewer" });
  expect(within(card).getByRole("link", { name: "reviewer" })).toHaveAttribute("href", "/agents/reviewer?project=~");
});
