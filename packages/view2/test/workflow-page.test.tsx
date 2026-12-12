import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { StepView, WorkflowView } from "@sous-run/sdk";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogWorld, detailPath, workflowViews } from "./helpers/catalog.ts";

// E's pageWorkflow head and canvas, and the card of a step. The canvas is ticket 8's RunGraph of
// the workflow's steps, none of them started: each step a box, each exit an arrow with its label.
// implement-ticket is billing-api's own workflow, release-notes is web's, and triage is the user's.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;
const triage = workflowViews.triage as WorkflowView;
const release = workflowViews["release-notes"] as WorkflowView;
const reviewer = agentViews.reviewer!;

/** The place of `view`: the dir of the project whose file it is, or "~" for the user's workflow. */
const placeOf = (view: WorkflowView) => (view.file.startsWith("/home/me/") ? "~" : (view.file.split("/.sous/")[0] as string));

/**
 * Renders the workflow page of `view`, read at its path with ?project, as the sidebar links it.
 * GET /workflows/<name> answers `view`, so a test can change a workflow of E's catalog.
 */
async function show(view: WorkflowView) {
  const place = placeOf(view);
  const world = catalogWorld();
  world.details = { ...world.details, [place === "~" ? detailPath("workflows", view.name) : detailPath("workflows", view.name, place)]: view };
  const page = `/workflows/${encodeURIComponent(view.name)}?project=${place === "~" ? "~" : encodeURIComponent(place)}`;
  await renderAt(<WorkflowPage name={view.name} project={place} />, page, world);
  await screen.findByRole("heading", { level: 1, name: view.name });
}

/** The box of the step `id`, as the graph marks it with data-step. */
function stepBox(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`button.node.step[data-step="${id}"]`);
  if (!found) throw new Error(`no box for the step ${id}`);
  return found;
}

const meta = () => {
  const found = document.querySelector(".meta");
  if (!(found instanceof HTMLElement)) throw new Error("no .meta");
  return found;
};

/** The open card of a step, once its h3 names `id`. */
async function cardOf(id: string) {
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: id });
  return card;
}

/** The value of the card's row `term`, the dd after its dt. */
const row = (card: HTMLElement, term: string) => within(card).getByText(term, { selector: "dt" }).nextElementSibling;

test("implement-ticket's head has its name, a disabled Edit with its hint, its description, and the meta with sous check passed", async () => {
  const user = userEvent.setup();
  await show(implement);
  expect(screen.getByText(implement.description!)).toBeInTheDocument();
  const line = within(meta());
  expect(line.getByText(implement.file)).toBeInTheDocument();
  expect(meta()).toHaveTextContent(`Project ${billing.name}`);
  expect(line.getByText("sous check passed")).toBeInTheDocument();
  expect(meta()).not.toHaveTextContent("Works in");

  const edit = screen.getByRole("button", { name: "Edit" });
  expect(edit).toHaveAttribute("aria-disabled", "true");
  for (let tab = 0; tab < 10 && document.activeElement !== edit; tab++) await user.tab();
  expect(edit).toHaveFocus();
  expect(await screen.findByText("Editing from the page comes later", {}, { timeout: 2000 })).toBeInTheDocument();
});

test("a user workflow's meta says Project any, shows its path with ~, and counts its one warning", async () => {
  await show(triage);
  expect(meta()).toHaveTextContent("Project any");
  await waitFor(() => expect(within(meta()).getByText("~/.sous/workflows/triage.md")).toBeInTheDocument());
  expect(within(meta()).getByText("sous check has 1 warning")).toBeInTheDocument();
});

test("two warnings make the meta say has 2 warnings", async () => {
  await show({ ...triage, warnings: [...triage.warnings, "the step triage names no model"] });
  expect(within(meta()).getByText("sous check has 2 warnings")).toBeInTheDocument();
});

test("a view with problems and no steps draws no node, has no hint, and says sous check failed", async () => {
  await show({ ...release, steps: [], problems: ["no step is the first"] });
  expect(within(meta()).getByText("sous check failed")).toBeInTheDocument();
  expect(document.querySelector(".react-flow__node")).toBeNull();
  expect(document.querySelector("#canvas")).not.toBeNull();
  expect(screen.queryByText("Click a step to see it.")).toBeNull();
});

test("each step of implement-ticket is a box with its name and agent, none started, and each exit an arrow with its label", async () => {
  await show(implement);
  await waitFor(() => stepBox("implement"));
  for (const step of implement.steps) {
    const box = stepBox(step.id);
    expect(box.querySelector(".nn")).toHaveTextContent(step.id);
    expect(box.querySelector(".k")).toHaveTextContent(step.agent!);
    expect(box.querySelector(".ns")).toHaveTextContent("idle");
    expect(box).toHaveClass("node", "step", "notstarted");
  }
  expect(document.querySelectorAll("button.node.step")).toHaveLength(implement.steps.length);
  expect(document.querySelectorAll(".node.working, .node.asking, .node.lit, .node.blocked, .node.failed")).toHaveLength(0);
  expect(document.querySelector('button.node.end[data-done=""]')).not.toHaveClass("done-lit");

  const labels = [
    ["Exit review from implement to review. The tests pass.", "implement>review"],
    ["Exit changes from review to implement. The change needs more work.", "review>implement"],
    ["Exit ship from review to verify.", "review>verify"],
    ["Exit fail from verify to implement. A case fails.", "verify>implement"],
    ["Exit pass from verify to done.", "verify>done:"],
  ];
  for (const [name, edge] of labels) {
    const label = screen.getByRole("button", { name });
    expect(label).toHaveAttribute("data-edge", edge);
    expect(document.querySelector(`path.e[data-key="${edge}"]`)).not.toBeNull();
  }
  // The labels come in the graph's order of its edges, so the names compare sorted.
  expect([...document.querySelectorAll(".elabel .cmd")].map((cmd) => cmd.textContent).sort()).toEqual(["changes", "fail", "pass", "review", "ship"]);
  expect(document.querySelectorAll(".elabel .cnt, path.e.taken, path.e.last")).toHaveLength(0);
  expect(screen.getByText("Click a step to see it.")).toBeInTheDocument();
});

test("release-notes' approval and script steps show their kind under their name", async () => {
  await show(release);
  await waitFor(() => stepBox("write"));
  expect(stepBox("write").querySelector(".k")).toHaveTextContent("writer");
  expect(stepBox("approve").querySelector(".k")).toHaveTextContent("approval");
  expect(stepBox("post").querySelector(".k")).toHaveTextContent("script");
});

test("a click on review opens its card with its kind, Agent link, model, cap and exits, and Escape closes it back to the box", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("review")));
  const card = await cardOf("review");
  expect(stepBox("review")).toHaveClass("sel");
  expect(row(card, "Kind")).toHaveTextContent("agent");
  const agent = within(card).getByRole("link", { name: "reviewer" });
  const href = router.buildLocation({ to: "/agents/$name", params: { name: "reviewer" }, search: { project: billing.dir } }).href;
  expect(agent).toHaveAttribute("href", href);
  expect(row(card, "Model")).toHaveTextContent(`Claude Code, ${reviewer.model}, ${reviewer.effort} effort`);
  expect(row(card, "Cap")).toHaveTextContent("3 entries");
  const exits = within(row(card, "Exits") as HTMLElement).getAllByRole("listitem");
  expect(exits.map((exit) => exit.textContent)).toEqual(["changes to implement. The change needs more work.", "ship to verify"]);

  await user.keyboard("{Escape}");
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(stepBox("review")).toHaveFocus();
  expect(stepBox("review")).not.toHaveClass("sel");
});

test("a step with no cap has no Cap row, and an exit named as its target shows the target once", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("implement")));
  const card = await cardOf("implement");
  expect(within(card).queryByText("Cap", { selector: "dt" })).toBeNull();
  const exits = within(row(card, "Exits") as HTMLElement).getAllByRole("listitem");
  expect(exits.map((exit) => exit.textContent)).toEqual(["review. The tests pass."]);
});

test("Close closes the card and gives focus back to its box", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("verify")));
  const card = await cardOf("verify");
  await user.click(within(card).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(stepBox("verify")).toHaveFocus();
});

test("a click on another step shows that step's card instead", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("review")));
  await cardOf("review");
  await user.click(stepBox("verify"));
  const card = await cardOf("verify");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(within(card).getByRole("link", { name: "verifier" })).toBeInTheDocument();
  expect(stepBox("verify")).toHaveClass("sel");
  expect(stepBox("review")).not.toHaveClass("sel");
});

test("a click on an exit's label closes the open card, as E's click falls through to the canvas on a workflow", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("review")));
  const card = await cardOf("review");

  await user.click(screen.getByRole("button", { name: "Exit ship from review to verify." }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(stepBox("review")).not.toHaveClass("sel");
});

test("a click on the empty canvas closes the open card", async () => {
  const user = userEvent.setup();
  await show(implement);
  await user.click(await waitFor(() => stepBox("review")));
  const card = await cardOf("review");
  await user.click(document.getElementById("canvas") as HTMLElement);
  await waitFor(() => expect(card).not.toBeInTheDocument());
});

test("an approval step's card and a script step's card have their kind and exits, and no Agent or Model", async () => {
  const user = userEvent.setup();
  await show(release);
  await user.click(await waitFor(() => stepBox("approve")));
  const approval = await cardOf("approve");
  expect(row(approval, "Kind")).toHaveTextContent("approval");
  expect(within(approval).queryByText("Agent", { selector: "dt" })).toBeNull();
  expect(within(approval).queryByText("Model", { selector: "dt" })).toBeNull();
  expect(within(approval).queryByRole("link")).toBeNull();
  const exits = within(row(approval, "Exits") as HTMLElement).getAllByRole("listitem");
  expect(exits.map((exit) => exit.textContent)).toEqual(["ship to post", "revise to write. The draft needs changes. The note says which."]);

  await user.keyboard("{Escape}");
  await waitFor(() => expect(approval).not.toBeInTheDocument());
  await user.click(stepBox("post"));
  const script = await cardOf("post");
  expect(row(script, "Kind")).toHaveTextContent("script");
  expect(within(script).queryByText("Agent", { selector: "dt" })).toBeNull();
  const posted = within(row(script, "Exits") as HTMLElement).getAllByRole("listitem");
  expect(posted.map((exit) => exit.textContent)).toEqual(["posted to done"]);
});

test("a user's workflow links its step's Agent row to the agent with ?project=~, a model it does not set reads as the program's default, and its exit done to done reads done", async () => {
  const user = userEvent.setup();
  await show(triage);
  await user.click(await waitFor(() => stepBox("triage")));
  const card = await cardOf("triage");
  expect(within(card).getByRole("link", { name: "triager" })).toHaveAttribute("href", "/agents/triager?project=~");
  expect(row(card, "Model")).toHaveTextContent("Claude Code, the program's default model");
  const exits = within(row(card, "Exits") as HTMLElement).getAllByRole("listitem");
  expect(exits.map((exit) => exit.textContent)).toEqual(["done"]);
});

test("an agent step that names no agent says it is a plain session, with no link", async () => {
  const user = userEvent.setup();
  const plain: StepView = { id: "ask", kind: "agent", harness: "codex", model: "gpt-5.5-codex", effort: "low", exits: [], state: "idle", entries: [] };
  await show({ ...triage, steps: [plain] });
  await user.click(await waitFor(() => stepBox("ask")));
  const card = await cardOf("ask");
  expect(row(card, "Agent")).toHaveTextContent("none, a plain session");
  expect(within(card).queryByRole("link")).toBeNull();
  expect(row(card, "Model")).toHaveTextContent("Codex, gpt-5.5-codex, low effort");
  expect(within(card).queryByText("Exits", { selector: "dt" })).toBeNull();
});
