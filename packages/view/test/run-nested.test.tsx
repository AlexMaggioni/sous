import type { RunView } from "@sous-run/sdk";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { RunGraph } from "../src/run/graph.tsx";
import { openAt } from "./helpers/app.tsx";
import { NESTED_DONE, NESTED_RUNNING } from "./helpers/nested-run.ts";

// The page on a real run of a workflow step (ticket 10): the step wrap-up opens round its child
// frame with the nested workflow's steps, the child's done lights when the child ends, the step
// after it shows the message the nested workflow's last step handed on, the step after a script
// step shows the script's last output, and the thread of the workflow step holds its child's events.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ID = NESTED_DONE.id;

function draw(run: RunView): void {
  render(<RunGraph run={run} selection={null} lit={null} onSelect={() => undefined} />);
}

function stepBox(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`button.node.step[data-step="${key}"]`);
  if (!found) throw new Error(`no box for the step ${key}`);
  return found;
}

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

test("while the nested workflow runs, the workflow step opens round its child frame, with the child's steps inside it and the one at work lit", () => {
  draw(NESTED_RUNNING);
  const box = document.querySelector<HTMLElement>('.frame-box[data-open="wrap-up"]');
  expect(box).not.toBeNull();
  const head = stepBox("wrap-up");
  expect(head).toHaveClass("open-head", "lit");
  expect(head.querySelector(".k")).toHaveTextContent("workflow");
  expect(head.querySelector(".ns")).toHaveTextContent("running, 1 entry");

  expect(stepBox("wrap-up.1/last-tests").querySelector(".ns")).toHaveTextContent("done, 1 entry");
  expect(stepBox("wrap-up.1/last-tests").querySelector(".k")).toHaveTextContent("script");
  expect(stepBox("wrap-up.1/summary")).toHaveClass("working", "lit");
  expect(arrow("implement>wrap-up")).toHaveClass("taken");
  expect(arrow("wrap-up.1/last-tests>wrap-up.1/summary")).toHaveClass("last");
  expect(arrow("wrap-up.1/summary>done:wrap-up.1")).not.toHaveClass("taken");
  expect(document.querySelector('button.node.end[data-done="wrap-up.1"]')).not.toHaveClass("done-lit");
  expect(stepBox("post")).toHaveClass("notstarted");
  expect(arrow("wrap-up>post")).not.toHaveClass("taken");

  const open = placeOf("wrap-up");
  for (const id of ["wrap-up.1/last-tests", "wrap-up.1/summary", "done:wrap-up.1"]) {
    const inner = placeOf(id);
    expect(inner.x).toBeGreaterThanOrEqual(open.x);
    expect(inner.y).toBeGreaterThan(open.y);
    expect(inner.x + inner.w).toBeLessThanOrEqual(open.x + open.w);
    expect(inner.y + inner.h).toBeLessThanOrEqual(open.y + open.h);
  }
});

test("once the run ends, the child frame's done lights, and the exits into it and out of the workflow step are taken", () => {
  draw(NESTED_DONE);
  expect(document.querySelector('.frame-box[data-open="wrap-up"]')).not.toBeNull();
  expect(stepBox("wrap-up").querySelector(".ns")).toHaveTextContent("done, 1 entry");
  expect(document.querySelector('button.node.end[data-done="wrap-up.1"]')).toHaveClass("done-lit");
  expect(document.querySelector('button.node.end[data-done=""]')).toHaveClass("done-lit");
  expect(arrow("wrap-up.1/summary>done:wrap-up.1")).toHaveClass("taken");
  expect(arrow("wrap-up>post")).toHaveClass("taken");
  expect(arrow("post>done:")).toHaveClass("last");
});

/** Opens the run page at `path` on the done run and returns the step panel, once it shows. */
async function panelAt(path: string): Promise<HTMLElement> {
  openAt(path, undefined, { views: { [ID]: NESTED_DONE } });
  await waitFor(() => expect(document.querySelector(".step-pop")).not.toBeNull());
  return document.querySelector<HTMLElement>(".step-pop")!;
}

const entrySection = (panel: HTMLElement, path: string) => within(panel).getByRole("region", { name: `Entry ${path}` });

test("the panel of the step after the workflow step shows the message the nested workflow's last step handed on", async () => {
  const panel = await panelAt(`/runs/${ID}?step=post`);
  const entry = entrySection(panel, "post.1");
  expect(entry.querySelector(".entry-from")).toHaveTextContent("After wrap-up.1 took post.");
  expect(entry).toHaveTextContent("Message it received");
  expect(entry).toHaveTextContent("The summary of TK-7 is in summary.md.");
});

test("the panel of the nested workflow's first step shows the message the workflow step received, as the engine gave it (8.1)", async () => {
  const panel = await panelAt(`/runs/${ID}?step=wrap-up.1%2Flast-tests`);
  const entry = entrySection(panel, "wrap-up.1/last-tests.1");
  expect(entry).toHaveTextContent("Message it received");
  expect(entry).toHaveTextContent("Implemented TK-7 in src/export.ts.");
});

test("the panel of the step after a script step shows the script's last output as the message it received", async () => {
  const panel = await panelAt(`/runs/${ID}?step=wrap-up.1%2Fsummary`);
  const entry = entrySection(panel, "wrap-up.1/summary.1");
  expect(entry.querySelector(".entry-from")).toHaveTextContent("After wrap-up.1/last-tests.1 took summary.");
  expect(entry).toHaveTextContent("Message it received");
  expect(entry).toHaveTextContent("12 tests pass.");
});

test("the workflow step's panel shows its entry's result and the nested workflow's summary.md", async () => {
  const panel = await panelAt(`/runs/${ID}?step=wrap-up`);
  const entry = entrySection(panel, "wrap-up.1");
  expect(entry).toHaveTextContent("The summary of TK-7 is in summary.md.");
  expect(within(entry).getByRole("link", { name: /summary\.md/ })).toBeInTheDocument();
});

test("the thread of the workflow step holds its child's events, and the handoff out of it", async () => {
  openAt(`/runs/${ID}?step=wrap-up`, undefined, { views: { [ID]: NESTED_DONE } });
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector("[data-kind]")).not.toBeNull());
  expect(pane.querySelector(".filter")).toHaveTextContent("Only the step wrap-up");
  const rows = [...pane.querySelectorAll<HTMLElement>(".msgs [data-kind]")];
  expect(rows.map((row) => row.getAttribute("data-kind"))).toEqual(["entered", "entered", "script", "entered", "handoff", "handoff", "entered"]);
  expect(rows[1]).toHaveTextContent("wrap-up.1/last-tests.1 started.");
  expect(rows[4]).toHaveTextContent("wrap-up.1/summary.1");
  expect(rows[5]).toHaveTextContent("wrap-up.1");
  expect(rows[5]).toHaveTextContent("The summary of TK-7 is in summary.md.");
});
