import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { HelperRow, MemberView, Need, RouteView, Run } from "../src/api/contract.ts";
import { centerGraph } from "../src/graph/center.ts";
import { TeamGraph } from "../src/graph/team-graph.tsx";
import type { Lit, Selection } from "../src/pages/run.tsx";
import { runs } from "./helpers/runs.ts";

// The team graph of E's run r-7k2m: setup, implementer, reviewer asking you, and verifier.

const r7k2m = runs["r-7k2m"]!;

/** r-7k2m with `change` applied to its route from `from` to `to`. */
function withRoute(from: string, to: string, change: Partial<RouteView>): Run {
  const team = r7k2m.team!;
  return { ...r7k2m, team: { ...team, routes: team.routes.map((r) => (r.from === from && r.to === to ? { ...r, ...change } : r)) } };
}

/** Draws `run`'s graph and returns the onSelect it calls. */
function draw(run: Run = r7k2m, { selection = null, lit = null }: { selection?: Selection; lit?: Lit } = {}) {
  const onSelect = vi.fn<(selection: Selection) => void>();
  render(<TeamGraph run={run} selection={selection} lit={lit} onSelect={onSelect} />);
  return onSelect;
}

/** The node of a member, as E marks it with data-member. */
function node(name: string): Element {
  const found = document.querySelector(`.node[data-member="${name}"]`);
  if (!found) throw new Error(`no node for ${name}`);
  return found;
}

/** The arrow of the route from `from` to `to`, as E marks it with data-key. */
function edge(from: string, to: string): Element {
  const found = document.querySelector(`.e[data-key="${from}>${to}"]`);
  if (!found) throw new Error(`no edge from ${from} to ${to}`);
  return found;
}

test("the reviewer node has E's asking class and line, and its avatar", () => {
  draw();
  const reviewer = node("reviewer");
  expect(reviewer.tagName).toBe("BUTTON");
  expect(reviewer).toHaveClass("node", "asking", "lit");
  expect(reviewer).toHaveTextContent("reviewer");
  expect(reviewer).toHaveTextContent("asks you a question");
  expect(reviewer.querySelector("svg.av")).not.toBeNull();
  expect(node("verifier")).toHaveClass("notstarted");
  expect(node("verifier")).not.toHaveClass("asking");
  expect(node("setup")).toHaveClass("setup");
});

test("the edge from implementer to reviewer has the label pnpm test in .cmd, and every route its arrow", () => {
  draw();
  const label = screen.getByRole("button", { name: "Route implementer to reviewer, pnpm test" });
  expect(label).toHaveClass("elabel");
  expect(label.querySelector(".cmd")).toHaveTextContent("pnpm test");
  expect(label.querySelector(".fail")).toBeNull();
  for (const route of r7k2m.team!.routes) expect(edge(route.from, route.to)).toHaveClass("e");
  expect(edge("implementer", "reviewer").getAttribute("marker-end")).toBe("url(#ah)");
});

test("a route whose last attempt failed shows .fail in its label", () => {
  draw(withRoute("implementer", "reviewer", { failed: 1, failLast: true }));
  const label = screen.getByRole("button", { name: "Route implementer to reviewer, pnpm test, the last attempt failed" });
  const fail = label.querySelector(".fail");
  expect(fail).not.toBeNull();
  expect(fail).toHaveAttribute("title", "The last attempt failed");
});

test("lit puts .hl on the route from implementer to reviewer only, and on its two members", () => {
  draw(r7k2m, { lit: { from: "implementer", to: "reviewer" } });
  const arrows = [...document.querySelectorAll(".e.hl")].map((e) => e.getAttribute("data-key"));
  expect(arrows).toEqual(["implementer>reviewer"]);
  const labels = [...document.querySelectorAll(".elabel.hl")].map((e) => e.getAttribute("data-route"));
  expect(labels).toEqual(["implementer>reviewer"]);
  const nodes = [...document.querySelectorAll(".node.hl")].map((e) => e.getAttribute("data-member")).sort();
  expect(nodes).toEqual(["implementer", "reviewer"]);
});

test("a click on the reviewer node calls onSelect with the member, and a click on a route with from and to", async () => {
  const user = userEvent.setup();
  const onSelect = draw();
  await user.click(node("reviewer"));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "reviewer" });
  await user.click(screen.getByRole("button", { name: "Route implementer to reviewer, pnpm test" }));
  expect(onSelect).toHaveBeenLastCalledWith({ from: "implementer", to: "reviewer" });
  expect(onSelect).toHaveBeenCalledTimes(2);
});

test("a click on the selected member clears the selection", async () => {
  const user = userEvent.setup();
  const onSelect = draw(r7k2m, { selection: { member: "reviewer" } });
  expect(node("reviewer")).toHaveClass("sel");
  await user.click(node("reviewer"));
  expect(onSelect).toHaveBeenLastCalledWith(null);
});

test("a route with no label is one tab stop, named for its route, and Enter selects it", () => {
  const onSelect = draw();
  const route = screen.getByLabelText("Route verifier to implementer");
  expect(route).toHaveAttribute("tabindex", "0");
  route.focus();
  fireEvent.keyDown(route, { key: "Enter" });
  expect(onSelect).toHaveBeenLastCalledWith({ from: "verifier", to: "implementer" });
  // A labeled route's arrow takes no focus, since its label button does.
  const named = screen.getAllByRole("button", { name: /^Route implementer to reviewer\b/ });
  expect(named.map((e) => e.tagName)).toEqual(["BUTTON"]);
});

/** A copy of r-7k2m with `more`, so helpers/runs.ts stays as it is. */
const copyOf = (more: Partial<Run>): Run => ({ ...r7k2m, ...more });

/** r-7k2m with `team`'s routes changed by `change`, each named from>to. */
function withRoutes(changes: Record<string, Partial<RouteView>>): Run {
  const team = r7k2m.team!;
  return copyOf({ team: { ...team, routes: team.routes.map((r) => ({ ...r, ...changes[`${r.from}>${r.to}`] })) } });
}

/** The reviewer's open question to the person. */
const question: Need = { member: "reviewer", kind: "question", seq: 3, text: "Which invoices?", at: "2026-12-05T09:03:00.000Z" };

/** The end node done or "you", as E marks it with data-end. */
function end(kind: "done" | "person"): Element {
  const found = document.querySelector(`.node[data-end="${kind}"]`);
  if (!found) throw new Error(`no ${kind} node`);
  return found;
}

/** A helper of depth 1 that implementer started. */
const explore: HelperRow = {
  id: "r-9h1c",
  name: "explore",
  member: "implementer",
  status: "running",
  needsYou: false,
  depth: 1,
  task: "Find where the invoices page builds its table.",
  joined: false,
  join: { run: "r-9h1c", member: "explore", can: true, command: "sous join r-9h1c explore" },
  kind: "session",
  members: [{ name: "explore", harness: "claude" }],
  place: "folder",
  folder: "/work/web",
};

test("with the reviewer's need open, its edge to you is E's ask edge and you are asking", () => {
  draw(copyOf({ needs: [question] }));
  const ask = edge("reviewer", "person");
  expect(ask).toHaveClass("e", "ask");
  expect(ask.getAttribute("marker-end")).toBe("url(#ah-ask)");
  expect(end("person")).toHaveClass("node", "end", "person", "asking");
});

test("with no need open, you are not asking and the ask edge is no ask", () => {
  draw();
  expect(end("person")).not.toHaveClass("asking");
  expect(edge("reviewer", "person")).not.toHaveClass("ask");
});

test("a route to you never taken is idle-person, with the plain arrowhead", () => {
  const team = r7k2m.team!;
  const approval: RouteView = { from: "reviewer", to: "person", approval: true, next: false, taken: 0, failed: 0, last: false, failLast: false };
  draw(copyOf({ team: { ...team, routes: [...team.routes, approval] } }));
  const idle = edge("reviewer", "person");
  expect(idle).toHaveClass("e", "idle-person");
  expect(idle.getAttribute("marker-end")).toBe("url(#ah)");
  expect(screen.getByRole("button", { name: "Route reviewer to person, approval" })).toHaveTextContent("approval");
});

test("the route of the newest entry is last, and a taken one taken, each with its arrowhead and count", () => {
  draw(withRoutes({ "implementer>reviewer": { taken: 2, last: true }, "reviewer>implementer": { taken: 1 } }));
  const last = edge("implementer", "reviewer");
  expect(last).toHaveClass("e", "last");
  expect(last).not.toHaveClass("taken");
  expect(last.getAttribute("marker-end")).toBe("url(#ah-last)");
  expect(screen.getByRole("button", { name: "Route implementer to reviewer, pnpm test, taken 2 times" }).querySelector(".cnt")).toHaveAttribute("title", "Taken 2 times");

  const taken = edge("reviewer", "implementer");
  expect(taken).toHaveClass("e", "taken");
  expect(taken.getAttribute("marker-end")).toBe("url(#ah-taken)");
  const count = screen.getByRole("button", { name: "Route reviewer to implementer, taken 1 time" });
  expect(count).toHaveClass("elabel", "bare");
  expect(count.querySelector(".cnt")).toHaveTextContent("1");
  expect(count.querySelector(".cnt")).toHaveAttribute("title", "Taken 1 time");
});

test("a helper of depth 1 has its node beside its member, and a dashed edge with no arrowhead or route", () => {
  draw(copyOf({ helpers: [explore] }));
  const helper = document.querySelector(`.node[data-helper="r-9h1c"]`);
  expect(helper).toHaveClass("node", "helper");
  expect(helper).not.toHaveClass("joined");
  expect(helper).toHaveAttribute("data-name", "explore");
  expect(helper).toHaveTextContent("explore");
  expect(helper?.querySelector(".k")).toHaveTextContent("helper");
  expect(helper?.querySelector("svg.av")).not.toBeNull();

  const line = edge("implementer", "helper:r-9h1c");
  expect(line).toHaveClass("e", "helper");
  expect(line).not.toHaveAttribute("marker-end");
  expect(document.querySelector(`.hit[data-route="implementer>helper:r-9h1c"]`)).toBeNull();
  expect(screen.queryByLabelText(/^Route implementer to helper/)).toBeNull();
});

test("a joined helper reads joined", () => {
  draw(copyOf({ helpers: [{ ...explore, joined: true }] }));
  const helper = document.querySelector(`.node[data-helper="r-9h1c"]`);
  expect(helper).toHaveClass("helper", "joined");
  expect(helper?.querySelector(".k")).toHaveTextContent("joined");
});

test("the done, you and helper nodes call onSelect with done, person and the helper's own id", async () => {
  const user = userEvent.setup();
  const onSelect = draw(copyOf({ helpers: [explore] }));
  await user.click(end("done"));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "done" });
  await user.click(end("person"));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "person" });
  await user.click(document.querySelector(`.node[data-helper="r-9h1c"]`)!);
  expect(onSelect).toHaveBeenLastCalledWith({ member: "r-9h1c" });
  expect(onSelect).toHaveBeenCalledTimes(3);
});

test("an overseer on the team has no node and no arrow (Q8)", () => {
  const team = r7k2m.team!;
  const overseer: MemberView = { ...r7k2m.members.find((m) => m.name === "reviewer")!, name: "overseer", agent: "overseer", state: "idle", lit: false };
  const watch: RouteView = { from: "overseer", to: "implementer", approval: false, next: false, taken: 1, failed: 0, last: false, failLast: false };
  draw(
    copyOf({
      team: { ...team, members: [...team.members, "overseer"], routes: [...team.routes, watch], asked: [...team.asked, "overseer"] },
      members: [...r7k2m.members, overseer],
    }),
  );
  expect(document.querySelector(`.node[data-member="overseer"]`)).toBeNull();
  expect(document.querySelector(`[data-name="overseer"]`)).toBeNull();
  expect(document.querySelectorAll(`.e[data-key^="overseer>"]`)).toHaveLength(0);
  expect(screen.queryByLabelText(/^Route overseer/)).toBeNull();
  for (const name of team.members) expect(node(name)).toHaveClass("node");
});

test("a route with no label shows E's .on look on its arrow while it has focus, and not after", () => {
  draw();
  const route = screen.getByLabelText("Route verifier to implementer");
  expect(edge("verifier", "implementer")).not.toHaveClass("focus");
  act(() => route.focus());
  expect(edge("verifier", "implementer")).toHaveClass("e", "focus");
  expect(document.querySelectorAll(".e.focus")).toHaveLength(1);
  act(() => route.blur());
  expect(edge("verifier", "implementer")).not.toHaveClass("focus");
});

test("Tab reaches every node before any route, as in E's DOM", () => {
  draw(copyOf({ helpers: [explore] }));
  const graph = document.querySelector(".graph")!;
  const stops = [...graph.querySelectorAll<HTMLElement>("button, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.hasAttribute("disabled"));
  const kinds = stops.map((el) => (el.classList.contains("node") ? "node" : el.hasAttribute("data-route") ? "route" : "other"));
  expect(kinds).not.toContain("other");
  const firstRoute = kinds.indexOf("route");
  expect(firstRoute).toBeGreaterThan(0);
  expect(kinds.slice(firstRoute)).not.toContain("node");
  expect(kinds.filter((kind) => kind === "node")).toHaveLength(document.querySelectorAll(".node").length);
});

/** A canvas whose box is `box` and whose content is `content` wide and tall, holding `nodes`. */
function canvasOf(box: DOMRect, content: { width: number; height: number }, nodes: Array<{ className: string; box: DOMRect }>): HTMLElement {
  const canvas = document.createElement("div");
  Object.defineProperty(canvas, "clientWidth", { value: box.width });
  Object.defineProperty(canvas, "clientHeight", { value: box.height });
  Object.defineProperty(canvas, "scrollWidth", { value: content.width });
  Object.defineProperty(canvas, "scrollHeight", { value: content.height });
  canvas.getBoundingClientRect = () => box;
  for (const { className, box: nodeBox } of nodes) {
    const el = document.createElement("button");
    el.className = className;
    el.getBoundingClientRect = () => nodeBox;
    canvas.append(el);
  }
  document.body.append(canvas);
  return canvas;
}

/** E's step: the node's middle less the canvas's middle, on one axis. */
const offset = (node: number, nodeSize: number, canvas: number, canvasSize: number) => node + nodeSize / 2 - (canvas + canvasSize / 2);

test("centerGraph scrolls a graph wider than its canvas by E's offset to the lit node, and a narrower one not at all", () => {
  const box = new DOMRect(100, 50, 400, 300);
  const lit = new DOMRect(600, 420, 212, 70);
  const asking = new DOMRect(150, 90, 212, 70);
  const wide = canvasOf(box, { width: 900, height: 900 }, [
    { className: "node asking", box: asking },
    { className: "node lit", box: lit },
  ]);
  centerGraph(wide);
  expect(wide.scrollLeft).toBe(offset(lit.left, lit.width, box.left, box.width));
  expect(wide.scrollTop).toBe(offset(lit.top, lit.height, box.top, box.height));

  // With no lit node, the asking node; and only across, since the graph fits the canvas's height.
  const across = canvasOf(box, { width: 900, height: 300 }, [{ className: "node asking", box: lit }]);
  centerGraph(across);
  expect(across.scrollLeft).toBe(offset(lit.left, lit.width, box.left, box.width));
  expect(across.scrollTop).toBe(0);

  const narrow = canvasOf(box, { width: 400, height: 300 }, [{ className: "node lit", box: lit }]);
  centerGraph(narrow);
  expect(narrow.scrollLeft).toBe(0);
  expect(narrow.scrollTop).toBe(0);
});

test("centerGraph leaves the canvas where it is when a node in it has the focus, so Tab's scroll to that node stays", () => {
  const box = new DOMRect(100, 50, 400, 300);
  const canvas = canvasOf(box, { width: 900, height: 900 }, [
    { className: "node lit", box: new DOMRect(600, 420, 212, 70) },
    { className: "node end person asking", box: new DOMRect(150, 90, 212, 70) },
  ]);
  const you = canvas.querySelector<HTMLButtonElement>(".node.end");
  you?.focus();
  expect(document.activeElement).toBe(you);
  centerGraph(canvas);
  expect(canvas.scrollLeft).toBe(0);
  expect(canvas.scrollTop).toBe(0);
  canvas.remove();
});

test("centerGraph still scrolls to the lit node when the focus is outside the canvas", () => {
  const box = new DOMRect(100, 50, 400, 300);
  const lit = new DOMRect(600, 420, 212, 70);
  const canvas = canvasOf(box, { width: 900, height: 900 }, [{ className: "node lit", box: lit }]);
  const outside = document.createElement("a");
  outside.href = "/runs";
  document.body.append(outside);
  outside.focus();
  expect(document.activeElement).toBe(outside);
  centerGraph(canvas);
  expect(canvas.scrollLeft).toBe(offset(lit.left, lit.width, box.left, box.width));
  expect(canvas.scrollTop).toBe(offset(lit.top, lit.height, box.top, box.height));
  canvas.remove();
  outside.remove();
});

test("the done node whose card is open is .sel, and a second click on it opens it again, as E's end click does", async () => {
  const user = userEvent.setup();
  const onSelect = draw(r7k2m, { selection: { member: "done" } });
  expect(end("done")).toHaveClass("sel");
  await user.click(end("done"));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "done" });
  expect(onSelect).toHaveBeenCalledTimes(1);
});

test("a click on a route's arrow, its .hit path, calls onSelect with from and to", async () => {
  const user = userEvent.setup();
  const onSelect = draw();
  const hit = document.querySelector('.react-flow__edge .hit[data-route="reviewer>verifier"]');
  if (!(hit instanceof SVGElement)) throw new Error("no hit path from reviewer to verifier");
  await user.click(hit);
  expect(onSelect).toHaveBeenLastCalledWith({ from: "reviewer", to: "verifier" });
  expect(onSelect).toHaveBeenCalledTimes(1);
});
