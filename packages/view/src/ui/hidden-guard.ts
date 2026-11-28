// The last guard against hidden characters on the page. Each part of the page passes the words of a
// workflow file, an agent or an outside item through visible(), so each hidden character shows as
// its code. This guard watches the page and does the same to any text or tooltip a part shows
// without it, so a part that forgets cannot reorder or hide the words a person reads before a yes.
// The observer runs before the browser paints, so the raw text never shows.
import { visible, visibleLines } from "../visible.ts";

/** The attributes whose text a person reads, as a tooltip, a field's hint or an image's words. */
const READ = ["title", "placeholder", "alt", "aria-label"];

/** Text a person types, or that the page never shows, keeps its characters. */
const SKIP = "textarea, script, style, [contenteditable]";

function fixText(node: Node) {
  const value = node.nodeValue;
  if (!value || node.parentElement?.closest(SKIP)) return;
  const fixed = visibleLines(value);
  if (fixed !== value) node.nodeValue = fixed;
}

function fixAttributes(element: Element) {
  for (const name of READ) {
    const value = element.getAttribute(name);
    if (value !== null && visible(value) !== value) element.setAttribute(name, visible(value));
  }
}

function fixTree(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) return fixText(node);
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  fixAttributes(node as Element);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    if (next.nodeType === Node.TEXT_NODE) fixText(next);
    else fixAttributes(next as Element);
  }
}

/** Shows each hidden character under `root` as its code, now and after every change. Returns the stop. */
export function guardHidden(root: Node): () => void {
  fixTree(root);
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "characterData") fixText(change.target);
      else if (change.type === "attributes") fixAttributes(change.target as Element);
      else change.addedNodes.forEach(fixTree);
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: READ });
  return () => observer.disconnect();
}
