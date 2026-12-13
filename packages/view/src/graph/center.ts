// E's centerGraph in mocks/e-graph-chat/app.js: when the graph is wider or taller than its canvas,
// the canvas starts with the member that holds the work in view. With no member at work, as on a
// workflow's page, it starts with the first step in view.

/**
 * Scrolls `canvas` once so the lit node (.node.lit), else the asking node (.node.asking), sits in
 * its middle. It scrolls across only when the canvas scrolls across (scrollWidth > clientWidth),
 * and down only when it scrolls down, each by the node's middle less the canvas's middle. With no
 * such node, it scrolls across the same way to the first step (.node.step), and not down, so the
 * graph shows from its top with its steps in view: lanes of exits that go back sit left of the
 * steps, and on a phone they could push the steps out of the canvas. When an element in the canvas
 * has the focus, as when Tab reached a node before the frame that centers the graph, it scrolls
 * nothing, so the browser's scroll to that element stays.
 */
export function centerGraph(canvas: HTMLElement): void {
  if (canvas.contains(document.activeElement)) return;
  const lit = canvas.querySelector(".node.lit") ?? canvas.querySelector(".node.asking");
  const target = lit ?? canvas.querySelector(".node.step");
  if (!target) return;
  const node = target.getBoundingClientRect();
  const box = canvas.getBoundingClientRect();
  if (canvas.scrollWidth > canvas.clientWidth) canvas.scrollLeft += node.left + node.width / 2 - (box.left + box.width / 2);
  if (lit && canvas.scrollHeight > canvas.clientHeight) canvas.scrollTop += node.top + node.height / 2 - (box.top + box.height / 2);
}
