import { expect, test } from "vitest";
import { centerGraph } from "../src/graph/center.ts";

// centerGraph, which the run's graph calls once after its first layout. These tests came from the
// copied team-graph.test.tsx, whose other tests read the team graph that the run's graph replaced.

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

test("with no lit or asking node, centerGraph scrolls a wider graph across so its first step sits in the middle, and not down", () => {
  // A workflow's page at 375 px: nothing has started, and lanes of exits that go back sit left of
  // the steps, so at scrollLeft 0 the steps would start past the canvas's right edge.
  const box = new DOMRect(0, 120, 375, 500);
  const first = new DOMRect(277, 156, 212, 70);
  const wide = canvasOf(box, { width: 590, height: 900 }, [
    { className: "node end", box: new DOMRect(339, 900, 88, 34) },
    { className: "node step", box: first },
    { className: "node step", box: new DOMRect(277, 270, 212, 70) },
  ]);
  centerGraph(wide);
  expect(wide.scrollLeft).toBe(offset(first.left, first.width, box.left, box.width));
  expect(wide.scrollTop).toBe(0);
  wide.remove();

  const narrow = canvasOf(box, { width: 375, height: 900 }, [{ className: "node step", box: first }]);
  centerGraph(narrow);
  expect(narrow.scrollLeft).toBe(0);
  expect(narrow.scrollTop).toBe(0);
  narrow.remove();
});
