import type { RunView } from "@sous-run/sdk";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { RunGraph } from "../src/run/graph.tsx";
import type { ThreadFilter } from "../src/run/model.ts";
import { runViews, SCOUT_WHY } from "./helpers/run-views.ts";

// The run's graph (brief item 3): each step a box with its avatar or the mark of its kind, its
// state and its count of entries, each exit an arrow with its name, its `when` and how many times
// the run took it, the step at work lit, a workflow or parallel step open in place on its frames,
// and a helper beside the step that started it.

const view = (id: string): RunView => runViews[id]!;

/** Draws the graph of `run` and returns the onSelect it calls. */
function draw(run: RunView, { selection = null, lit = null }: { selection?: ThreadFilter; lit?: string | null } = {}) {
  const onSelect = vi.fn<(selection: ThreadFilter) => void>();
  render(<RunGraph run={run} selection={selection} lit={lit} onSelect={onSelect} />);
  return onSelect;
}

/** The button of the step of `key`. */
function stepBox(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`button.node.step[data-step="${key}"]`);
  if (!found) throw new Error(`no box for the step ${key}`);
  return found;
}

/** The arrow of `from>to`. */
function arrow(key: string): Element {
  const found = document.querySelector(`path.e[data-key="${key}"]`);
  if (!found) throw new Error(`no arrow ${key}`);
  return found;
}

/** Where React Flow placed the node of `id`, from its transform, and its size from its box. */
function placeOf(id: string): { x: number; y: number; w: number; h: number } {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find((each) => each.dataset.id === id);
  if (!node) throw new Error(`no node ${id}`);
  const [, x, y] = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(node.style.transform) ?? [];
  const inner = node.querySelector<HTMLElement>("[style]")!;
  return { x: Number(x), y: Number(y), w: Number.parseFloat(inner.style.width), h: Number.parseFloat(inner.style.height) };
}

test("each step of r-7k2m is one button with its avatar or mark, its name, its agent or kind, its state and its count of entries", () => {
  draw(view("r-7k2m"));
  const implement = stepBox("implement");
  expect(implement.querySelector(".nn")).toHaveTextContent("implement");
  expect(implement.querySelector(".k")).toHaveTextContent("implementer");
  expect(implement.querySelector(".ns")).toHaveTextContent("done, 1 entry");
  expect(implement.querySelector('svg.av [fill="var(--av-sage)"]')).not.toBeNull();
  expect(implement).not.toHaveClass("lit");

  const review = stepBox("review");
  expect(review).toHaveClass("node", "step", "working", "lit");
  expect(review.querySelector(".k")).toHaveTextContent("reviewer");
  expect(review.querySelector(".ns")).toHaveTextContent("running, 1 entry");
  expect(review.querySelector('svg.av [fill="var(--av-lavender)"]')).not.toBeNull();

  const verify = stepBox("verify");
  expect(verify).toHaveClass("notstarted");
  expect(verify).not.toHaveClass("lit");
  expect(verify.querySelector(".k")).toHaveTextContent("script");
  expect(verify.querySelector(".ns")).toHaveTextContent(/^idle$/);
});

test("an approval, a script, a workflow and a parallel step each show the mark of their kind, and no agent's color", () => {
  const marks: string[] = [];
  for (const [run, key] of [
    ["r-2b7e", "check"],
    ["r-7k2m", "verify"],
    ["r-n3st", "wrap-up"],
    ["r-p4r1", "review"],
  ] as const) {
    const { unmount } = render(<RunGraph run={view(run)} selection={null} lit={null} onSelect={() => undefined} />);
    const svg = stepBox(key).querySelector("svg.av")!;
    expect(svg.querySelector('rect[fill="var(--bg-selected)"]')).not.toBeNull();
    expect(svg.innerHTML).not.toContain("--av-");
    marks.push(svg.innerHTML);
    unmount();
  }
  expect(new Set(marks).size).toBe(4);
});

test("a step that waits for the person is lit and asking, and a blocked step is marked blocked", () => {
  const { unmount } = render(<RunGraph run={view("r-3f9a")} selection={null} lit={null} onSelect={() => undefined} />);
  expect(stepBox("decide")).toHaveClass("asking", "lit");
  expect(stepBox("decide").querySelector(".ns")).toHaveTextContent("waiting, 1 entry");
  unmount();

  const second = render(<RunGraph run={view("r-2b7e")} selection={null} lit={null} onSelect={() => undefined} />);
  expect(stepBox("check")).toHaveClass("asking", "lit");
  expect(stepBox("check").querySelector(".k")).toHaveTextContent("approval");
  expect(stepBox("draft")).not.toHaveClass("lit");
  second.unmount();

  draw(view("r-6e0b"));
  expect(stepBox("review")).toHaveClass("blocked");
  expect(stepBox("review").querySelector(".ns")).toHaveTextContent("blocked, 1 entry");
});

test("each exit is an arrow whose label names it, its when cut short and the times the run took it, and the exit taken last is marked", () => {
  draw(view("r-7k2m"));
  const review = screen.getByRole("button", { name: "Exit review from implement to review. The tests pass. Taken 1 time." });
  expect(review).toHaveClass("elabel", "exit");
  expect(review).toHaveAttribute("data-edge", "implement>review");
  expect(review.querySelector(".cmd")).toHaveTextContent("review");
  expect(review.querySelector(".xw")).toHaveTextContent("The tests pass.");
  expect(review.querySelector(".cnt")).toHaveTextContent("1");
  expect(arrow("implement>review")).toHaveClass("e", "last");
  expect(arrow("implement>review").getAttribute("marker-end")).toBe("url(#ah-last)");

  // A when longer than 24 characters shows cut, and the label's title and name hold it whole.
  const changes = screen.getByRole("button", { name: "Exit changes from review to implement. The change needs more work." });
  expect(changes.querySelector(".xw")).toHaveTextContent("The change needs more w…");
  expect(changes).toHaveAttribute("title", "Exit changes from review to implement. The change needs more work.");
  expect(changes.querySelector(".cnt")).toBeNull();
  expect(arrow("review>implement")).not.toHaveClass("taken");
  expect(arrow("review>implement")).not.toHaveClass("last");

  expect(screen.getByRole("button", { name: "Exit ship from review to verify." })).toHaveAttribute("data-edge", "review>verify");
  expect(screen.getByRole("button", { name: "Exit pass from verify to done." })).toHaveAttribute("data-edge", "verify>done:");
  expect(screen.getByRole("button", { name: "Exit fail from verify to implement. The checks fail." })).toHaveAttribute("data-edge", "verify>implement");
});

test("an exit the run took before the last one is marked taken, with its own arrowhead", () => {
  const run = view("r-7k2m");
  const [implement, review, verify] = run.frame.steps;
  const sentBack = { ...review!, exits: review!.exits.map((exit) => (exit.name === "changes" ? { ...exit, taken: 2 } : exit)) };
  draw({ ...run, frame: { ...run.frame, steps: [implement!, sentBack, verify!] } });
  expect(arrow("review>implement")).toHaveClass("taken");
  expect(arrow("review>implement").getAttribute("marker-end")).toBe("url(#ah-taken)");
  expect(screen.getByRole("button", { name: "Exit changes from review to implement. The change needs more work. Taken 2 times." })).toBeInTheDocument();
  expect(arrow("implement>review")).toHaveClass("last");
});

test("a when that is not a sentence follows its exit as a clause in the label's name and title", () => {
  const run = view("r-7k2m");
  const [implement, review, verify] = run.frame.steps;
  const clause = { ...review!, exits: review!.exits.map((exit) => (exit.name === "ship" ? { ...exit, when: "the review passes", taken: 2 } : exit)) };
  draw({ ...run, frame: { ...run.frame, steps: [implement!, clause, verify!] } });
  const ship = screen.getByRole("button", { name: "Exit ship from review to verify, when the review passes. Taken 2 times." });
  expect(ship).toHaveAttribute("title", "Exit ship from review to verify, when the review passes. Taken 2 times.");
});

test("an exit to done ends at its frame's done, which lights once the run is done", () => {
  draw(view("r-8c1d"));
  const done = document.querySelector('button.node.end[data-done=""]');
  expect(done).toHaveClass("done-lit");
  expect(arrow("build>done:")).toHaveClass("last");
  expect(screen.getByRole("button", { name: "Exit done from build to done. Taken 1 time." })).toBeInTheDocument();
});

test("the done of a run at work does not light", () => {
  draw(view("r-7k2m"));
  expect(document.querySelector('button.node.end[data-done=""]')).not.toHaveClass("done-lit");
});

test("a workflow step opens in place round its frame, with the frame's steps, exits and done inside it", () => {
  draw(view("r-n3st"));
  const box = document.querySelector<HTMLElement>('.frame-box[data-open="wrap-up"]');
  expect(box).not.toBeNull();
  const head = box!.querySelector<HTMLElement>('button[data-step="wrap-up"]')!;
  expect(head).toHaveClass("open-head", "lit");
  expect(head.querySelector(".k")).toHaveTextContent("workflow");
  expect(head.querySelector(".ns")).toHaveTextContent("running, 1 entry");
  expect(box!.querySelectorAll("button")).toHaveLength(1);

  expect(stepBox("wrap-up.1/summary")).toHaveClass("working", "lit");
  expect(stepBox("wrap-up.1/check")).toHaveClass("notstarted");
  expect(arrow("wrap-up.1/summary>wrap-up.1/check")).toHaveClass("e");
  expect(arrow("wrap-up.1/check>done:wrap-up.1")).toHaveClass("e");
  expect(document.querySelector('button.node.end[data-done="wrap-up.1"]')).not.toBeNull();
  expect(screen.getByRole("button", { name: "Exit fail from check to summary. The check fails." })).toBeInTheDocument();

  const open = placeOf("wrap-up");
  for (const id of ["wrap-up.1/summary", "wrap-up.1/check", "done:wrap-up.1"]) {
    const inner = placeOf(id);
    expect(inner.x).toBeGreaterThanOrEqual(open.x);
    expect(inner.y).toBeGreaterThan(open.y);
    expect(inner.x + inner.w).toBeLessThanOrEqual(open.x + open.w);
    expect(inner.y + inner.h).toBeLessThanOrEqual(open.y + open.h);
  }
});

test("a parallel step opens in place with its branches side by side, each under its name", () => {
  draw(view("r-p4r1"));
  expect(document.querySelector('.frame-box[data-open="review"]')).not.toBeNull();
  expect([...document.querySelectorAll(".frame-cap")].map((caption) => caption.textContent)).toEqual(["correctness", "style"]);
  const correctness = stepBox("review.1/correctness/correctness");
  const style = stepBox("review.1/style/style");
  expect(correctness).toHaveClass("asking", "lit");
  expect(style).toHaveClass("asking", "lit");
  const left = placeOf("review.1/correctness/correctness");
  const right = placeOf("review.1/style/style");
  expect(right.y).toBe(left.y);
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.w);
  expect(stepBox("merge")).toHaveClass("notstarted");
  expect(arrow("review>merge")).toHaveClass("e");
});

test("a helper sits beside the step that started it, joined by a line with no label", () => {
  draw(view("r-n3st"));
  const helper = document.querySelector<HTMLElement>('button.node.helper[data-helper="implement.1/~scout"]')!;
  expect(helper.querySelector(".nt")).toHaveTextContent("scout");
  expect(helper.querySelector(".k")).toHaveTextContent("done");
  const line = arrow("implement>helper:implement.1/~scout");
  expect(line).toHaveClass("helper");
  expect(document.querySelector('.elabel[data-edge="implement>helper:implement.1/~scout"]')).toBeNull();
  const owner = placeOf("implement");
  const beside = placeOf("helper:implement.1/~scout");
  expect(beside.x).toBeGreaterThanOrEqual(owner.x + owner.w);
  expect(beside.y).toBeLessThan(owner.y + owner.h);
  expect(beside.y + beside.h).toBeGreaterThan(owner.y);
});

test("a helper's node says why its starter started it", () => {
  draw(view("r-n3st"));
  const helper = document.querySelector<HTMLElement>('button.node.helper[data-helper="implement.1/~scout"]')!;
  expect(helper).toHaveAttribute("title", SCOUT_WHY);
});

test("a click on a step selects it, and a click on a label selects its exit", async () => {
  const user = userEvent.setup();
  const onSelect = draw(view("r-7k2m"));
  await user.click(stepBox("review"));
  expect(onSelect).toHaveBeenLastCalledWith({ step: "review" });
  await user.click(screen.getByRole("button", { name: /^Exit review from implement to review\./ }));
  expect(onSelect).toHaveBeenLastCalledWith({ from: "implement", to: "review" });
});

test("a click on an arrow, on the wider path round it, selects its exit", async () => {
  const user = userEvent.setup();
  const onSelect = draw(view("r-7k2m"));
  const hit = document.querySelector<SVGPathElement>('path.hit[data-edge="implement>review"]');
  expect(hit).not.toBeNull();
  await user.click(hit!);
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenLastCalledWith({ from: "implement", to: "review" });
});

test("the selected step shows .sel, and a second click on it clears the selection", async () => {
  const user = userEvent.setup();
  const onSelect = draw(view("r-7k2m"), { selection: { step: "review" } });
  expect(stepBox("review")).toHaveClass("sel");
  expect(stepBox("implement")).not.toHaveClass("sel");
  await user.click(stepBox("review"));
  expect(onSelect).toHaveBeenLastCalledWith(null);
});

test("a click on a helper selects the first step of its frame, and an open step's head selects the open step", async () => {
  const user = userEvent.setup();
  const onSelect = draw(view("r-n3st"));
  await user.click(document.querySelector<HTMLElement>('button.node.helper[data-helper="implement.1/~scout"]')!);
  expect(onSelect).toHaveBeenLastCalledWith({ step: "implement.1/~scout/main" });
  await user.click(stepBox("wrap-up"));
  expect(onSelect).toHaveBeenLastCalledWith({ step: "wrap-up" });
  await user.click(stepBox("wrap-up.1/summary"));
  expect(onSelect).toHaveBeenLastCalledWith({ step: "wrap-up.1/summary" });
});

test("lit puts .hl on the box or the arrow a hovered thread row names, and on nothing else", () => {
  const { unmount } = render(<RunGraph run={view("r-7k2m")} selection={null} lit="implement" onSelect={() => undefined} />);
  expect([...document.querySelectorAll(".node.hl")].map((node) => node.getAttribute("data-step"))).toEqual(["implement"]);
  expect(document.querySelectorAll(".e.hl")).toHaveLength(0);
  unmount();
  draw(view("r-7k2m"), { lit: "implement>review" });
  expect([...document.querySelectorAll(".e.hl")].map((edge) => edge.getAttribute("data-key"))).toEqual(["implement>review"]);
  expect([...document.querySelectorAll(".elabel.hl")].map((label) => label.getAttribute("data-edge"))).toEqual(["implement>review"]);
  expect(document.querySelectorAll(".node.hl")).toHaveLength(0);
});

test("each box and each labeled arrow is one tab stop, and nothing else in the graph takes focus", () => {
  draw(view("r-n3st"));
  const graph = document.querySelector(".graph")!;
  const focusable = [...graph.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled);
  const boxes = graph.querySelectorAll(".node");
  const labels = graph.querySelectorAll(".elabel");
  expect(focusable).toHaveLength(boxes.length + labels.length);
  for (const node of graph.querySelectorAll(".react-flow__node")) expect(node.querySelectorAll("button")).toHaveLength(1);
  // Every box comes before every arrow's label, so Tab reaches the steps first.
  const firstLabel = focusable.findIndex((el) => el.classList.contains("elabel"));
  expect(focusable.slice(firstLabel).every((el) => el.classList.contains("elabel"))).toBe(true);
});
